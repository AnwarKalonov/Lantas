/**
 * Sight and control for the floating screen assistant.
 *
 * The user never sees a preview of their own screen inside the card. What the
 * model gets is a private copy of the whole screen: a picture with every
 * visible window outlined and named, the front window's accessibility controls
 * boxed with their refs, and a labelled 16×10 grid over the whole display.
 * That picture is sent to the model and thrown away.
 *
 * Reading is accessibility-first. Every control has a role, a label, a value,
 * a screen rectangle and a child-index path, so a model can press the control
 * itself instead of guessing a pixel. The grid and the cell names are the
 * fallback for things the accessibility tree cannot name (canvas, video, a
 * blank area of a page). Coordinates are fractions of the whole screen once a
 * picture has been taken, and of the front window before the first picture.
 *
 * Acting uses Core Graphics through the native side, and a blue pointer is
 * drawn on the display so the user can watch the step.
 */

import type { ChatImage } from "./providers";
import type { Showcase } from "./types";
import { screenPermission } from "./native";
import { parseSky, skySignature, skyStepLabel } from "./sky";
import type { AnnotationKind, AnnotationTarget } from "./live/annotations";
import {
  describeCursorMotion,
  getCursorMotion,
  parseCursorMotionArgs,
  setCursorMotion,
} from "./live/cursorMotion";
import { annotateOnScreen, clearAnnotations, nextMarkId } from "./live/overlay";

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenElement {
  ref: string;
  /** Child indices from the window root; used for a direct AX press. */
  path?: string;
  role: string;
  subrole?: string;
  title: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled?: boolean;
  focused?: boolean;
}

export interface ScreenTree {
  app: string;
  window: string;
  frame?: ScreenRect;
  elements: ScreenElement[];
  /** Readable text of the window, in tree order. */
  text?: string;
  truncated?: boolean;
  error?: string;
}

export interface ScreenWindowInfo {
  app: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  focused?: boolean;
  minimized?: boolean;
}

export interface ScreenInfo {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenShot extends ScreenRect {
  /** Raw data URL. Kept in memory only; never rendered in the card. */
  image: string;
  app: string;
  window: string;
  display: ScreenInfo;
}

export interface ScreenResult {
  ok: boolean;
  summary: string;
  content: string;
  resource: string;
  images?: ChatImage[];
  /** Files, images or charts the transcript and notch draw. */
  showcase?: Showcase;
}

export interface ScreenSight {
  tree: ScreenTree | null;
  shot: ScreenShot | null;
  content: string;
  images?: ChatImage[];
  /** A fresh screenshot was requested but macOS would not provide one. */
  captureFailed?: boolean;
}

const COLUMNS = "ABCDEFGHIJKLMNOP";
const COLS = COLUMNS.length;
const ROWS = 10;

let latestElements: ScreenElement[] = [];
let latestApp = "";
/** Front-window frame from the last tree or snapshot. Used for x/y fractions
 * only before any whole-screen picture exists. */
let latestWindowFrame: ScreenRect | null = null;
let latestPoint: { x: number; y: number } | null = null;
let latestShot: ScreenShot | null = null;
let hideTimer: number | undefined;
/** One pending hide for a point mark, so a new mark can cancel the old one. */
let pointTimer: number | undefined;
/** Strictly increasing stamp so the overlay can ignore delayed resends. */
let cursorStamp = 0;

async function invoke<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    throw new Error("Screen control needs the Lantas desktop app.");
  }
  const { invoke: call } = await import("@tauri-apps/api/core");
  return await call<T>(name, args);
}

export async function screenInfo(): Promise<ScreenInfo> {
  return await invoke<ScreenInfo>("screen_info");
}

/** The user's pointer in global screen points, or null when it is unknown. */
export async function screenPointer(): Promise<{ x: number; y: number } | null> {
  try {
    const point = await invoke<{ x: number; y: number }>("screen_pointer");
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      return { x: Number(point.x), y: Number(point.y) };
    }
  } catch {
    /* older build */
  }
  return null;
}

export async function screenControlAllowed(): Promise<boolean> {
  try {
    return await invoke<boolean>("screen_control_permission");
  } catch {
    return false;
  }
}

/** Adds Lantas to the Accessibility list and asks macOS for the switch. */
export async function requestScreenControl(): Promise<boolean> {
  try {
    return await invoke<boolean>("screen_control_request");
  } catch {
    return false;
  }
}

export async function readScreenTree(): Promise<ScreenTree> {
  const raw = await invoke<string>("screen_ax_tree");
  const parsed = JSON.parse(raw) as ScreenTree;
  latestApp = parsed.app || latestApp;
  latestElements = Array.isArray(parsed.elements) ? parsed.elements : [];
  latestWindowFrame =
    parsed.frame && parsed.frame.width > 1 && parsed.frame.height > 1
      ? { ...parsed.frame }
      : null;
  return parsed;
}

/** Remembers which app the next keys and text should go to. "" clears it. */
export function rememberScreenApp(app: string): void {
  latestApp = app;
  latestElements = [];
  latestWindowFrame = null;
  latestPoint = null;
}

export async function readScreenWindows(): Promise<{
  app: string;
  windows: ScreenWindowInfo[];
}> {
  const raw = await invoke<string>("screen_windows");
  return JSON.parse(raw) as { app: string; windows: ScreenWindowInfo[] };
}

export interface DesktopWindow {
  app: string;
  title: string;
  pid: number;
  id?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  front?: boolean;
}

export interface DesktopInfo {
  display: ScreenInfo;
  windows: DesktopWindow[];
}

/** Every on-screen window on the Mac, not just the one in front. */
export async function readDesktop(): Promise<DesktopInfo> {
  const raw = await invoke<string>("screen_desktop");
  return JSON.parse(raw) as DesktopInfo;
}

/** Names of the apps installed on this Mac. */
export async function listScreenApps(): Promise<string[]> {
  const raw = await invoke<string>("screen_apps");
  const parsed = JSON.parse(raw) as { apps?: unknown };
  return Array.isArray(parsed.apps) ? parsed.apps.map((name) => String(name)) : [];
}

/**
 * Opens a file, folder, URL or app with macOS's own opener.
 *
 * This is a native call, so it does not depend on a shell starting in a
 * working directory that may not exist.
 */
export async function openScreenTarget(
  path: string,
  options: { reveal?: boolean; app?: string } = {},
): Promise<string> {
  return await invoke<string>("open_target", {
    path,
    reveal: Boolean(options.reveal),
    app: options.app ?? null,
  });
}

/**
 * The old floating screen side chat is gone. Computer use now runs in the
 * main thread and draws on the click-through overlay, so there is no card
 * over the target window to move out of the way before a click.
 */
export async function passPointerThrough(): Promise<void> {
  /* nothing to pass through */
}

/** Directory, file, or empty when the path does not exist or cannot be read. */
async function pathKind(path: string): Promise<"dir" | "file" | ""> {
  if (!path || !path.startsWith("/")) return "";
  try {
    const fs = await import("@tauri-apps/plugin-fs");
    const info = await fs.stat(path);
    if (info.isDirectory) return "dir";
    if (info.isFile) return "file";
  } catch {
    /* no fs scope, or the path is missing */
  }
  return "";
}

async function pathExists(path: string): Promise<boolean> {
  if (!path || !path.startsWith("/")) return false;
  try {
    const fs = await import("@tauri-apps/plugin-fs");
    return await fs.exists(path);
  } catch {
    return false;
  }
}

/**
 * Finds a name inside one folder, exactly first and then ignoring case and
 * common folder words. This is what makes “open my invoices folder” work when
 * Spotlight is off or has not indexed the folder yet.
 */
async function findEntryIn(dir: string, name: string): Promise<string> {
  const wanted = name.trim();
  if (!wanted) return "";
  const direct = `${dir}/${wanted}`;
  if (await pathExists(direct)) return direct;
  try {
    const fs = await import("@tauri-apps/plugin-fs");
    const entries = await fs.readDir(dir);
    const want = wanted.toLowerCase();
    const exact = entries.find((entry) => entry.name.toLowerCase() === want);
    if (exact) return `${dir}/${exact.name}`;
    const partial = entries.find((entry) => entry.name.toLowerCase().includes(want));
    if (partial) return `${dir}/${partial.name}`;
  } catch {
    /* folder missing or not readable */
  }
  return "";
}

/** “the my invoices folder” -> “invoices”; “Downloads/report.pdf” stays whole. */
function simplifyFolderName(value: string): string {
  let name = value.trim().replace(/^["'“”‘’]+|[\"'“”‘’]+$/g, "").trim();
  name = name
    .replace(/^(?:please\s+)?(?:the|my|our|this)\s+/i, "")
    .replace(/^(?:folder|directory)\s+/i, "")
    .replace(/\s+(?:folder|directory|dir)$/i, "")
    .trim();
  return name;
}

/**
 * Turns a name the user would actually say into a real path.
 *
 * “Desktop/my invoices” means the Desktop folder, “resume.pdf” is looked up
 * with Spotlight, and `~` is the home folder. No absolute path required.
 * A folder that exists on disk under the home folder or a common folder wins
 * over Spotlight, so opening a folder never depends on the index.
 */
export async function naturalPath(
  raw: string,
  options: { preferDir?: boolean } = {},
): Promise<string> {
  let value = raw.trim().replace(/^["'“”‘’]+|[\"'“”‘’]+$/g, "").trim();
  if (!value) return "";
  // A URL is opened as written. Searching Spotlight for “https://…” costs a
  // second and can return a bookmark file with the same text.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  const { homeDir } = await import("@tauri-apps/api/path");
  const home = (await homeDir()).replace(/\/$/, "");
  const folders: Record<string, string> = {
    desktop: `${home}/Desktop`,
    downloads: `${home}/Downloads`,
    documents: `${home}/Documents`,
    pictures: `${home}/Pictures`,
    music: `${home}/Music`,
    movies: `${home}/Movies`,
    public: `${home}/Public`,
    applications: "/Applications",
    apps: "/Applications",
    home,
    trash: `${home}/.Trash`,
  };
  // “invoices folder on the desktop” / “invoices in Downloads”.
  const located = /^(.+?)\s+(?:folder\s+)?(?:on|in)\s+(?:the\s+)?([a-z]+)$/i.exec(value);
  if (located && folders[located[2].toLowerCase().replace(/[^a-z]/g, "")]) {
    const name = simplifyFolderName(located[1]);
    const base = folders[located[2].toLowerCase().replace(/[^a-z]/g, "")];
    value = name ? `${base.split("/").pop()}/${name}` : base;
  }
  const [head, ...rest] = value.split("/");
  const key = head.toLowerCase().replace(/[^a-z]/g, "");
  if (folders[key]) return rest.length ? `${folders[key]}/${rest.join("/")}` : folders[key];
  if (value === "~") return home;
  if (value.startsWith("~/")) return `${home}${value.slice(1)}`;
  if (value.startsWith("/")) return value;

  // A bare name: check the usual places on disk first, exact match then
  // case-insensitive. This is fast and does not need Spotlight.
  const name = simplifyFolderName(value);
  const places = [
    home,
    `${home}/Desktop`,
    `${home}/Documents`,
    `${home}/Downloads`,
    `${home}/Pictures`,
    `${home}/Movies`,
    `${home}/Music`,
    `${home}/Public`,
  ];
  const candidates = name && name !== value ? [name, value] : [value];
  let partialHit = "";
  for (const candidate of candidates) {
    for (const place of places) {
      const hit = await findEntryIn(place, candidate);
      if (!hit) continue;
      const kind = await pathKind(hit);
      if (options.preferDir) {
        if (kind === "dir") return hit;
        if (!partialHit) partialHit = hit;
      } else {
        return hit;
      }
    }
  }
  if (partialHit) return partialHit;

  // Spotlight next (the Rust side also walks common folders as a fallback).
  const found = await searchScreenFiles(name || value, undefined, 8).catch(() => [] as FoundFile[]);
  if (found.length) {
    if (options.preferDir) {
      for (const entry of found) {
        if ((await pathKind(entry.path)) === "dir") return entry.path;
      }
    }
    return found[0].path;
  }
  return name && options.preferDir ? name : value;
}

/**
 * Expands `~` and the folder words without searching for anything.
 *
 * A path that is about to be created must never resolve to an existing file:
 * `naturalPath` searches by name, and its first hit would be overwritten.
 */
export async function newPath(raw: string): Promise<string> {
  const value = raw.trim();
  if (!value) return "";
  const { homeDir } = await import("@tauri-apps/api/path");
  const home = (await homeDir()).replace(/\/$/, "");
  if (value === "~") return home;
  if (value.startsWith("~/")) return `${home}${value.slice(1)}`;
  const [head, ...rest] = value.split("/");
  const key = head.toLowerCase().replace(/[^a-z]/g, "");
  const folders: Record<string, string> = {
    desktop: `${home}/Desktop`,
    downloads: `${home}/Downloads`,
    documents: `${home}/Documents`,
    pictures: `${home}/Pictures`,
    music: `${home}/Music`,
    movies: `${home}/Movies`,
    home,
  };
  if (folders[key]) return rest.length ? `${folders[key]}/${rest.join("/")}` : folders[key];
  return value;
}

export async function focusScreenApp(app: string, window?: string): Promise<string> {
  return await invoke<string>("screen_focus", { app, window });
}

/**
 * Opens an app in the background, without bringing it to the front or taking
 * focus from the user's own window. Used by Lantas's co-exist mode, where the
 * agent drives its own app while the user keeps working.
 */
export async function openScreenTargetBackground(app: string): Promise<void> {
  await invoke("open_target", { path: "", app, reveal: false, background: true });
}

export async function moveScreenPointer(x: number, y: number): Promise<void> {
  // The real macOS pointer always moves to the target. There is no separate
  // fake cursor: a small bubble on the overlay follows the real pointer.
  await invoke("screen_move", { x, y });
}

/** Moves the pointer straight with no glide. Used for drag frames. */
export async function moveScreenPointerFast(x: number, y: number): Promise<void> {
  await invoke("screen_move_fast", { x, y });
}

export async function clickScreen(
  x: number,
  y: number,
  button = "left",
  count = 1,
): Promise<void> {
  await invoke("screen_click", { x, y, button, count });
}

export async function scrollScreen(dx: number, dy: number): Promise<void> {
  await invoke("screen_scroll", { dx, dy });
}

export async function typeScreenText(text: string): Promise<void> {
  await invoke("screen_type", { text });
}

export async function pressScreenKey(key: string, modifiers: string[] = []): Promise<void> {
  await invoke("screen_key", { key, modifiers });
}

export interface FoundFile {
  path: string;
  name: string;
  dir: string;
  /** File extension, "folder", "app" or "file". */
  kind?: string;
  size?: number;
  /** Epoch milliseconds. */
  modified?: number;
  /** "name" or "content". */
  matched?: string;
}

/**
 * Searches this Mac directly for files: Spotlight by name and by words inside
 * text files, then a bounded folder walk. It never opens or drives Finder.
 */
export async function searchScreenFiles(
  query: string,
  root?: string,
  limit = 24,
): Promise<FoundFile[]> {
  const raw = await invoke<string>("file_search", {
    query,
    root: root || null,
    limit,
  });
  const parsed = JSON.parse(raw) as FoundFile[];
  return Array.isArray(parsed) ? parsed : [];
}

export interface FolderEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

/** Creates or replaces a text file anywhere on the Mac, folders included. */
export async function writeScreenFile(
  path: string,
  text: string,
  append = false,
): Promise<string> {
  return await invoke<string>("file_write", { path, text, append });
}

/** Renames one item; a folder destination keeps the item's name. */
export async function renameScreenTarget(from: string, to: string): Promise<string> {
  return await invoke<string>("file_rename", { from, to });
}

/** The immediate contents of a folder, folders first. */
export async function listScreenFolder(
  path: string,
  limit = 60,
): Promise<{ path: string; entries: FolderEntry[] }> {
  const raw = await invoke<string>("file_list", { path, limit });
  return JSON.parse(raw) as { path: string; entries: FolderEntry[] };
}

/** Whether macOS is letting Lantas read Desktop, Documents and Downloads. */
export async function fileAccess(): Promise<string> {
  try {
    return await invoke<string>("file_access");
  } catch {
    return "";
  }
}

export interface ScreenFileText {
  path: string;
  size: number;
  truncated: boolean;
  text: string;
}

/** Copies a file or folder natively; duplicate makes “name copy.ext” beside it. */
export async function copyScreenTarget(
  from: string,
  to = "",
  duplicate = false,
): Promise<string> {
  return await invoke<string>("file_copy", { from, to: to || null, duplicate });
}

export async function moveScreenTarget(from: string, to: string): Promise<string> {
  return await invoke<string>("file_move", { from, to });
}

export async function createScreenFolder(path: string): Promise<string> {
  return await invoke<string>("file_mkdir", { path });
}

/** Moves an item to the Trash, where Finder can put it back. */
export async function deleteScreenTarget(path: string): Promise<string> {
  return await invoke<string>("file_delete", { path });
}

/** Reads a text file without opening an app. */
export async function readScreenText(
  path: string,
  limit = 200_000,
): Promise<ScreenFileText> {
  const raw = await invoke<string>("file_read", { path, limit });
  return JSON.parse(raw) as ScreenFileText;
}

export interface ScreenShellResult {
  code: number | null;
  output: string;
  timedOut: boolean;
  cwd: string;
  command: string;
}

/** Runs one shell command on the Mac with a deadline. */
export async function runScreenCommand(
  command: string,
  cwd?: string,
  timeoutMs = 30_000,
): Promise<ScreenShellResult> {
  const raw = await invoke<string>("shell_run", {
    command,
    cwd: cwd || null,
    timeoutMs,
  });
  return JSON.parse(raw) as ScreenShellResult;
}

export async function readScreenClipboard(): Promise<string> {
  return await invoke<string>("clipboard_read");
}

export async function writeScreenClipboard(text: string): Promise<string> {
  return await invoke<string>("clipboard_write", { text });
}

export async function dragScreen(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): Promise<void> {
  await invoke("screen_drag", { fromX, fromY, toX, toY });
}

/** Holds one key down until `releaseScreenKey`. */
export async function holdScreenKey(key: string): Promise<void> {
  await invoke("screen_hold", { key });
}

/** Releases one held key, or every held input when `key` is "all". */
export async function releaseScreenKey(key: string): Promise<void> {
  await invoke("screen_release", { key });
}

/** Presses one mouse button at the pointer and keeps it down. */
export async function holdScreenMouse(button = "left"): Promise<void> {
  await invoke("screen_hold_mouse", { button });
}

/** Releases the mouse button held by `holdScreenMouse`. */
export async function releaseScreenMouse(): Promise<void> {
  await invoke("screen_release_mouse");
}

/** Releases every held key and mouse button. Safe to call when nothing is held. */
export async function releaseScreenInput(): Promise<void> {
  await invoke("screen_release_all");
}

/** Shows the blue Lantas pointer at a global screen point. */
export async function showScreenCursor(
  point: { x: number; y: number },
  options: {
    label?: string;
    down?: boolean;
    key?: string;
    w?: number;
    h?: number;
    /** Put the overlay pointer on the spot with a short straight hop. */
    instant?: boolean;
    /** The real cursor is already there; only update the bubble. */
    hold?: boolean;
  } = {},
): Promise<void> {
  latestPoint = point;
  if (hideTimer) window.clearTimeout(hideTimer);
  try {
    const info = await screenInfo();
    if (!info.width || !info.height) return;
    // Glide the real cursor to the point, then show only a bubble around it.
    if (!options.hold) await invoke("screen_move", { x: point.x, y: point.y }).catch(() => {});
    const { overlayShow } = await import("./native");
    await overlayShow();
    const { emitTo } = await import("@tauri-apps/api/event");
    cursorStamp = Math.max(Date.now(), cursorStamp + 1);
    const payload = {
      x: (point.x - info.x) / info.width,
      y: (point.y - info.y) / info.height,
      label: options.label,
      down: Boolean(options.down),
      key: options.key,
      w: options.w,
      h: options.h,
      motion: getCursorMotion(),
      reducedMotion: options.instant === true,
      at: cursorStamp,
    };
    await emitTo("screen-overlay", "lantas:screen-cursor", payload);
    // The overlay window may have just been created; its canvas listener is
    // not mounted yet and would drop the first event. Send it again while the
    // bundle loads, so the very first point is visible too.
    for (const delay of [350, 800, 1_400, 2_100]) {
      window.setTimeout(() => {
        void emitTo("screen-overlay", "lantas:screen-cursor", payload).catch(() => {});
      }, delay);
    }
  } catch {
    /* the card still works; the pointer is a visual aid */
  }
}

/**
 * Points at a fraction of the screen.
 *
 * A reply can name what it means with `<point x="0.4" y="0.2"/>` while the
 * model is looking at a picture of the whole display, so the fractions are
 * whole-screen fractions. Before any picture exists they refer to the front
 * window frame the tree described.
 */
export async function pointOnScreen(
  x: number,
  y: number,
  label?: string,
): Promise<boolean> {
  const info = await screenInfo().catch(() => null);
  if (!info || !info.width || !info.height) return false;
  const frame = latestShot ? bounds(latestShot) : latestWindowFrame ?? info;
  const clamp = (value: number) => {
    const fraction = value > 1 ? value / 100 : value;
    return Math.min(1, Math.max(0, fraction));
  };
  const point = {
    x: frame.x + clamp(x) * frame.width,
    y: frame.y + clamp(y) * frame.height,
  };
  await showScreenCursor(point, { label });
  if (pointTimer) window.clearTimeout(pointTimer);
  pointTimer = window.setTimeout(() => void hideScreenCursor(), 4_600);
  return true;
}

export async function hideScreenCursor(): Promise<void> {
  try {
    const { emitTo } = await import("@tauri-apps/api/event");
    await emitTo("screen-overlay", "lantas:screen-cursor", { hide: true });
  } catch {
    /* not in the desktop app */
  }
  // Leave the pointer visible for the point mark that may follow, then take
  // the transparent layer down so it is not a permanent window over every app.
  if (hideTimer) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(async () => {
    try {
      const { overlayHide } = await import("./native");
      await overlayHide();
    } catch {
      /* not in the desktop app */
    }
  }, 5200);
}

/* ── capture ──────────────────────────────────────────────────────────── */

/**
 * A picture of the whole screen, straight from macOS.
 *
 * The native snapshot hides Lantas's own floating card and pointer overlay
 * for the moment of capture, so the image shows every app and every stacked
 * window as the user sees it. It also returns the front window's frame and
 * name. Falls back to the plain display capture when the snapshot fails.
 */
export async function captureShot(fresh = true): Promise<ScreenShot | null> {
  if (!fresh && latestShot) return latestShot;

  try {
    const raw = await invoke<string>("screen_snapshot");
    const data = JSON.parse(raw) as {
      app?: string;
      window?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      image?: string;
      front?: {
        app?: string;
        window?: string;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      };
    };
    if (data.image && data.width && data.height) {
      const display = await screenInfo().catch(() => ({
        x: Number(data.x) || 0,
        y: Number(data.y) || 0,
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
      }));
      const front = data.front;
      if (front && Number(front.width) > 1 && Number(front.height) > 1) {
        latestWindowFrame = {
          x: Number(front.x) || 0,
          y: Number(front.y) || 0,
          width: Number(front.width) || 0,
          height: Number(front.height) || 0,
        };
      }
      latestShot = {
        image: `data:image/jpeg;base64,${data.image}`,
        x: Number(data.x) || 0,
        y: Number(data.y) || 0,
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
        app: front?.app || data.app || "the front app",
        window: front?.window ?? data.window ?? "",
        display,
      };
      return latestShot;
    }
  } catch {
    /* fall through to the display capture */
  }

  try {
    const { captureNativeScreen } = await import("./screen");
    const image = await captureNativeScreen();
    const display = await screenInfo();
    if (!image || !display.width || !display.height) return null;
    latestShot = {
      image,
      x: display.x,
      y: display.y,
      width: display.width,
      height: display.height,
      app: "Display",
      window: "whole screen",
      display,
    };
    return latestShot;
  } catch {
    return null;
  }
}

function bounds(shot: ScreenShot): ScreenRect {
  return { x: shot.x, y: shot.y, width: shot.width, height: shot.height };
}

/* ── the private picture ──────────────────────────────────────────────── */

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The screen capture could not be read."));
    image.src = source;
  });
}

function chip(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: { size?: number; colour?: string; background?: string } = {},
) {
  const size = options.size ?? 9;
  context.font = `600 ${size}px "SF Mono", ui-monospace, Menlo, monospace`;
  const width = context.measureText(text).width + 6;
  const height = size + 5;
  context.fillStyle = options.background ?? "rgba(8, 10, 16, 0.76)";
  context.beginPath();
  const radius = 3;
  if (typeof context.roundRect === "function") {
    context.roundRect(x, y, width, height, radius);
  } else {
    context.rect(x, y, width, height);
  }
  context.fill();
  context.fillStyle = options.colour ?? "rgba(236, 244, 255, 0.92)";
  context.fillText(text, x + 3, y + size);
  return width;
}

function intersects(a: ScreenRect, b: ScreenRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Draws the grid and control boxes on a copy of the shot.
 *
 * This is the part the user never sees. It is deliberately dense: a 16×10
 * major grid, a 4× sub-grid for eyeballing a point, every cell labelled, and
 * every accessibility control boxed with the ref the model can act on. A crop
 * (zoom) gets its own 8×6 grid so small text stays readable.
 */
async function annotate(
  shot: ScreenShot,
  tree: ScreenTree | null,
  options: {
    crop?: ScreenRect;
    cols?: number;
    rows?: number;
    zoom?: boolean;
    windows?: DesktopWindow[];
  } = {},
): Promise<ChatImage | undefined> {
  try {
    const image = await loadImage(shot.image);
    const source = options.crop ?? bounds(shot);
    const scaleX = image.naturalWidth / Math.max(1, shot.width);
    const scaleY = image.naturalHeight / Math.max(1, shot.height);
    const clipX = Math.max(0, (source.x - shot.x) * scaleX);
    const clipY = Math.max(0, (source.y - shot.y) * scaleY);
    const clipW = Math.min(image.naturalWidth - clipX, source.width * scaleX);
    const clipH = Math.min(image.naturalHeight - clipY, source.height * scaleY);
    if (clipW < 8 || clipH < 8) return undefined;

    const outW = Math.round(Math.min(1600, Math.max(options.zoom ? 900 : 1080, clipW)));
    const outH = Math.round((clipH / clipW) * outW);
    // The caption sits above the picture instead of covering the window's own
    // title bar, tab strip or menu: those are often what the model needs.
    const bar = Math.max(24, Math.round(outH / 38));
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH + bar;
    const context = canvas.getContext("2d");
    if (!context) return undefined;

    context.drawImage(image, clipX, clipY, clipW, clipH, 0, bar, outW, outH);

    const cols = options.cols ?? COLS;
    const rows = options.rows ?? ROWS;
    const stepX = outW / cols;
    const stepY = outH / rows;
    const thin = Math.max(1, Math.round(outW / 1400));

    // Sub-grid: one quarter of a cell, faint enough not to hide the page.
    context.lineWidth = thin;
    context.strokeStyle = "rgba(74, 214, 255, 0.18)";
    context.beginPath();
    for (let column = 0; column <= cols * 4; column += 1) {
      const x = column * (stepX / 4);
      context.moveTo(x, bar);
      context.lineTo(x, bar + outH);
    }
    for (let row = 0; row <= rows * 4; row += 1) {
      const y = bar + row * (stepY / 4);
      context.moveTo(0, y);
      context.lineTo(outW, y);
    }
    context.stroke();

    // Major grid: the cells the model can name.
    context.lineWidth = Math.max(1.2, thin * 1.4);
    context.strokeStyle = "rgba(255, 92, 138, 0.34)";
    context.beginPath();
    for (let column = 0; column <= cols; column += 1) {
      const x = column * stepX;
      context.moveTo(x, bar);
      context.lineTo(x, bar + outH);
    }
    for (let row = 0; row <= rows; row += 1) {
      const y = bar + row * stepY;
      context.moveTo(0, y);
      context.lineTo(outW, y);
    }
    context.stroke();

    // Cell names, every cell. Small enough to ignore, useful when counting.
    const labelSize = Math.max(7, Math.min(10, Math.round(stepX / 12)));
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < cols; column += 1) {
        const name = `${COLUMNS[column] ?? "?"}${row + 1}`;
        chip(context, name, column * stepX + 2, bar + row * stepY + 2, {
          size: labelSize,
          colour: "rgba(255, 232, 242, 0.6)",
          background: "rgba(8, 10, 16, 0.32)",
        });
      }
    }

    // Every visible window, back to front, outlined and named. The front
    // window is green; stacked and background windows are dashed blue. This
    // is what lets the model see and point at anything on the desk.
    if (options.windows?.length) {
      const listed = options.windows.slice(0, 24);
      for (let index = listed.length - 1; index >= 0; index -= 1) {
        const entry = listed[index];
        const rect = {
          x: entry.x,
          y: entry.y,
          width: entry.w,
          height: entry.h,
        };
        if (rect.width < 40 || rect.height < 40) continue;
        if (!intersects(rect, source)) continue;
        const x = ((rect.x - source.x) / source.width) * outW;
        const y = bar + ((rect.y - source.y) / source.height) * outH;
        const w = (rect.width / source.width) * outW;
        const h = (rect.height / source.height) * outH;
        context.strokeStyle = entry.front
          ? "rgba(110, 255, 170, 0.9)"
          : "rgba(110, 205, 255, 0.66)";
        context.lineWidth = entry.front ? 2.2 : 1.3;
        context.setLineDash(entry.front ? [] : [7, 4]);
        context.strokeRect(x + 1.5, y + 1.5, Math.max(2, w - 3), Math.max(2, h - 3));
        context.setLineDash([]);
        const caption = `${entry.front ? "FRONT " : ""}${entry.app}${
          entry.title ? ` — ${entry.title}` : ""
        }`.slice(0, 60);
        const labelW = Math.min(outW - 8, context.measureText(caption).width + 40);
        const labelX = Math.max(2, Math.min(outW - labelW - 2, x + 4));
        const labelY = Math.max(bar + 2, Math.min(bar + outH - 18, y + 4));
        chip(context, caption, labelX, labelY, {
          size: 9,
          colour: entry.front ? "rgba(205, 255, 225, 0.98)" : "rgba(212, 240, 255, 0.95)",
          background: "rgba(8, 14, 22, 0.78)",
        });
      }
    }

    // Control boxes, in window points scaled onto the picture.
    if (tree?.elements?.length) {
      let drawn = 0;
      for (const element of tree.elements) {
        if (drawn >= 90) break;
        const rect = {
          x: shot.x + (element.x - shot.x),
          y: shot.y + (element.y - shot.y),
          width: element.w,
          height: element.h,
        };
        if (rect.width < 2 || rect.height < 2) continue;
        if (!intersects(rect, source)) continue;
        const x = ((rect.x - source.x) / source.width) * outW;
        const y = bar + ((rect.y - source.y) / source.height) * outH;
        const w = (rect.width / source.width) * outW;
        const h = (rect.height / source.height) * outH;
        const focused = Boolean(element.focused);
        context.strokeStyle = focused
          ? "rgba(92, 160, 255, 0.95)"
          : "rgba(255, 214, 102, 0.82)";
        context.lineWidth = focused ? 2 : 1.2;
        context.strokeRect(x + 0.5, y + 0.5, Math.max(1, w), Math.max(1, h));
        if (element.enabled === false) {
          context.setLineDash([3, 3]);
          context.strokeStyle = "rgba(255, 255, 255, 0.28)";
          context.strokeRect(x + 0.5, y + 0.5, Math.max(1, w), Math.max(1, h));
          context.setLineDash([]);
        }
        const tagY = y > 13 ? y - 13 : y + 1;
        chip(context, element.ref, x + 1, tagY, {
          size: 9,
          colour: "rgba(255, 236, 190, 0.98)",
          background: "rgba(20, 16, 8, 0.82)",
        });
        drawn += 1;
      }
    }

    // Header: what this picture is, and how to address it.
    context.fillStyle = "#07090f";
    context.fillRect(0, 0, outW, bar);
    const gradient = context.createLinearGradient(0, 0, 0, bar);
    gradient.addColorStop(0, "rgba(18, 26, 44, 0.9)");
    gradient.addColorStop(1, "rgba(7, 9, 15, 0.2)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, outW, bar);
    context.fillStyle = "rgba(226, 238, 255, 0.94)";
    context.font = `600 ${Math.max(10, Math.round(bar / 2.4))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const title = options.zoom
      ? `zoom · whole screen${shot.window ? ` (front: ${shot.app} — ${shot.window})` : ""} · ${Math.round(source.width)}×${Math.round(source.height)} pts`
      : `whole screen · front: ${shot.app}${shot.window ? ` — ${shot.window}` : ""} · ${Math.round(shot.width)}×${Math.round(shot.height)} pts`;
    context.fillText(title.slice(0, 96), 8, Math.round(bar * 0.66));
    context.fillStyle = "rgba(158, 190, 230, 0.78)";
    context.font = `500 ${Math.max(8, Math.round(bar / 3.4))}px "SF Mono", ui-monospace, monospace`;
    context.fillText(
      `grid ${cols}×${rows} · ref, cell ${COLUMNS[0]}1–${COLUMNS[cols - 1] ?? "?"}${rows}, x/y 0–1 of whole screen`.slice(0, 110),
      8,
      bar - 4,
    );

    return {
      mime: "image/jpeg",
      data: canvas.toDataURL("image/jpeg", 0.86).split(",")[1] ?? "",
    };
  } catch {
    return undefined;
  }
}

/* ── reading ──────────────────────────────────────────────────────────── */

function round(value: number): number {
  return Math.round(value);
}

function elementName(element: ScreenElement): string {
  return element.title || element.value || element.subrole || element.role;
}

function describeTree(
  tree: ScreenTree | null,
  shot: ScreenShot | null,
  note?: string,
  vision = true,
  desktop?: DesktopInfo | null,
  brief = false,
): string {
  const head = tree
    ? `App: ${tree.app || "unknown"}${tree.window ? ` — window: ${tree.window}` : ""}`
    : "The accessibility tree is not available.";
  const front = tree?.frame && tree.frame.width > 1 ? tree.frame : null;
  const geometry = shot
    ? `Whole screen: ${Math.round(shot.width)}×${Math.round(shot.height)} points at ${Math.round(shot.x)},${Math.round(shot.y)}${
        front
          ? `; front window: ${Math.round(front.width)}×${Math.round(front.height)} at ${Math.round(front.x)},${Math.round(front.y)}`
          : ""
      }.`
    : front
      ? `Front window: ${Math.round(front.width)}×${Math.round(front.height)} points at ${Math.round(front.x)},${Math.round(front.y)}.`
      : "";
  const grid = vision
    ? shot
      ? "Pictures attached: the whole screen as the user sees it, with every visible window outlined and named (the front window is green), the front window's controls boxed with refs, and a labelled 16×10 grid over the whole screen. You can see every app and every stacked window in that one picture. Click an element by ref (Lantas presses the control itself), a cell like \"G4\", or x/y as fractions of the whole screen (0–1). screenX/screenY are absolute screen points."
      : "Click an element by ref (Lantas presses the control itself), a cell like \"G4\", or x/y as fractions of the front window (0–1). screenX/screenY are absolute screen points."
    : "Click an element by ref (Lantas presses the control itself), a cell like \"G4\", or x/y (0–1) as fractions of the whole screen after a picture look; screenX/screenY are absolute screen points. This model cannot see a picture, so the exact rectangles and the visible text are the ground truth.";
  const desk = desktop?.windows?.length
    ? [
        `Desktop: ${desktop.windows.length} visible window${
          desktop.windows.length === 1 ? "" : "s"
        } on ${Math.round(desktop.display.width)}×${Math.round(desktop.display.height)}:`,
        ...desktop.windows.slice(0, 14).map(
          (entry) =>
            `${entry.front ? "• " : "  "}${entry.app}${
              entry.title ? ` — “${entry.title}”` : ""
            } ${Math.round(entry.w)}×${Math.round(entry.h)} at ${Math.round(entry.x)},${Math.round(
              entry.y,
            )}`,
        ),
        desktop.windows.length > 14
          ? `  …and ${desktop.windows.length - 14} more window${
              desktop.windows.length - 14 === 1 ? "" : "s"
            }.`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  if (!tree) {
    return [note, head, geometry, desk, grid].filter(Boolean).join("\n");
  }
  if (!tree.elements?.length) {
    return [
      note,
      head,
      geometry,
      desk,
      grid,
      `No labelled controls were exposed by this window.${tree.truncated ? " The tree was truncated." : ""}`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  const lines = tree.elements.slice(0, brief ? 70 : 120).map((element) => {
    const name = elementName(element);
    const value =
      element.value && element.value !== name
        ? `, value “${element.value.slice(0, 90)}”`
        : "";
    const state = element.enabled === false ? ", disabled" : element.focused ? ", focused" : "";
    return `${element.ref} ${element.role.replace(/^AX/, "")} “${name.slice(0, 120)}”${value}${state} — centre ${round(
      element.x + element.w / 2,
    )},${round(element.y + element.h / 2)} (${round(element.w)}×${round(element.h)})`;
  });
  // The readable text of the window, in tree order. It is the fastest way to
  // answer "what's on my screen?" without a click, and the whole answer for a
  // model that cannot see images.
  const text = (tree.text ?? "").trim();
  return [
    note,
    head,
    geometry,
    desk,
    grid,
    text ? `Visible text:\n${text.slice(0, brief ? 1_200 : 3_200)}` : "",
    `${tree.elements.length} controls${tree.truncated ? " (truncated)" : ""}:`,
    ...lines,
  ]
    .filter(Boolean)
    .join("\n");
}

/** One labelled picture of the whole display, every window outlined. */
async function desktopImage(desktop: DesktopInfo | null): Promise<ChatImage | null> {
  const shot = await captureShot();
  if (!shot) return null;
  const image = await annotate(shot, null, { windows: desktop?.windows ?? [] });
  return image ?? null;
}

async function observe(vision: boolean, note?: string, full = false): Promise<ScreenSight> {
  // The tree walk is the slow part, so it starts alongside the window list
  // instead of waiting for a screenshot first.
  const [read, desktop] = await Promise.all([
    readScreenTree()
      .then((tree) => ({ tree, problem: "" }))
      .catch((error: unknown) => ({
        tree: null as ScreenTree | null,
        problem: error instanceof Error ? error.message : String(error),
      })),
    readDesktop().catch(() => null),
  ]);
  const tree = read.tree;
  let shot = latestShot;
  let captureFailed = false;
  const images: ChatImage[] = [];
  // A picture costs a capture and a canvas draw, and the browser's speed comes
  // from returning text after an action. Only a full look — the first turn or
  // an explicit snapshot — pays for pixels; every other step returns the
  // controls and the visible text.
  if (vision && full) {
    const fresh = await captureShot();
    captureFailed = !fresh;
    // A failed capture must not silently reuse an older frame as if it were
    // the current screen. The old frame is only kept for coordinate geometry.
    shot = fresh ?? latestShot;
    // One picture of the whole screen: every visible app and every stacked
    // window, with the front window's controls boxed and the rest outlined.
    const image = fresh
      ? await annotate(fresh, tree, { windows: desktop?.windows ?? [] })
      : undefined;
    if (image) images.push(image);
  }
  const content = describeTree(
    tree,
    shot,
    [note, read.problem ? `Could not read the accessibility tree: ${read.problem}` : ""]
      .filter(Boolean)
      .join("\n\n") || undefined,
    vision,
    desktop,
    !full,
  );
  return {
    tree,
    shot,
    content,
    ...(images.length ? { images } : {}),
    ...(captureFailed ? { captureFailed } : {}),
  };
}

/** One observation for the first turn of a screen conversation. */
export async function screenSight(vision = true): Promise<ScreenSight> {
  return await observe(vision, undefined, true);
}

/* ── coordinates ──────────────────────────────────────────────────────── */

function num(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCell(value: string): { column: number; row: number } | null {
  const match = /^([A-Pa-p])\s*([1-9]|10)$/.exec(value.trim());
  if (!match) return null;
  return {
    column: COLUMNS.indexOf(match[1].toUpperCase()),
    row: Number(match[2]) - 1,
  };
}

function frameFor(shot: ScreenShot | null, info: ScreenInfo | null): ScreenRect {
  if (shot) return bounds(shot);
  if (info) return { x: info.x, y: info.y, width: info.width, height: info.height };
  return { x: 0, y: 0, width: 1, height: 1 };
}

async function resolvePoint(args: Record<string, unknown>): Promise<{
  x: number;
  y: number;
  label?: string;
  element?: ScreenElement;
}> {
  // A capture is only needed when neither the tree nor an earlier look gave a
  // frame; taking one here would put a screenshot in front of every click.
  const shot = latestShot;
  // After any look the picture is the whole screen, so cells and x/y are
  // whole-screen fractions. Before the first picture they are fractions of
  // the front window the tree describes.
  const info = shot || latestWindowFrame ? null : await screenInfo().catch(() => null);
  const frame = shot ? bounds(shot) : latestWindowFrame ?? frameFor(null, info);
  const label = typeof args.label === "string" ? args.label : undefined;

  const screenX = num(args.screenX ?? args.screen_x);
  const screenY = num(args.screenY ?? args.screen_y);
  if (screenX !== null && screenY !== null) {
    return { x: screenX, y: screenY, label };
  }

  const cell = String(args.cell ?? "").trim();
  if (cell) {
    const parsed = parseCell(cell);
    if (!parsed) {
      throw new Error(`“${cell}” is not a cell. Use a column A–P and a row 1–10, like G4.`);
    }
    return {
      x: frame.x + ((parsed.column + 0.5) / COLS) * frame.width,
      y: frame.y + ((parsed.row + 0.5) / ROWS) * frame.height,
      label: `cell ${cell.toUpperCase()}`,
    };
  }

  let normalizedX = num(args.x);
  let normalizedY = num(args.y);
  if (normalizedX !== null && normalizedY !== null) {
    // Models often answer on a 0–1000 grid. Accept it instead of treating 500
    // as 500 screens to the right.
    if (normalizedX > 1 || normalizedY > 1) {
      normalizedX /= 1000;
      normalizedY /= 1000;
    }
    normalizedX = Math.min(1, Math.max(0, normalizedX));
    normalizedY = Math.min(1, Math.max(0, normalizedY));
    return {
      x: frame.x + normalizedX * frame.width,
      y: frame.y + normalizedY * frame.height,
      label,
    };
  }

  const ref = String(args.ref ?? "").trim();
  const target = String(args.target ?? args.element ?? "")
    .trim()
    .toLowerCase();
  let element: ScreenElement | undefined;
  if (ref) element = latestElements.find((item) => item.ref === ref || item.ref === `s${ref}`);
  else if (target) {
    element = latestElements.find((item) =>
      `${item.title} ${item.value} ${item.role}`.toLowerCase().includes(target),
    );
  }
  if (!element) {
    throw new Error(
      "No target found. Call snapshot first, then use an element ref, a cell like G4, or x/y as fractions of the whole screen.",
    );
  }
  return {
    x: element.x + element.w / 2,
    y: element.y + element.h / 2,
    label: elementName(element).slice(0, 60),
    element,
  };
}

/** A window-point rectangle for a zoom, from a ref, a cell or a centre point. */
async function resolveRegion(
  args: Record<string, unknown>,
  shot: ScreenShot | null,
): Promise<ScreenRect> {
  const frame = frameFor(shot, null);
  const pad = (rect: ScreenRect): ScreenRect => {
    const x = Math.max(frame.x, rect.x);
    const y = Math.max(frame.y, rect.y);
    return {
      x,
      y,
      width: Math.max(40, Math.min(frame.x + frame.width - x, rect.width)),
      height: Math.max(30, Math.min(frame.y + frame.height - y, rect.height)),
    };
  };
  const ref = String(args.ref ?? "").trim();
  if (ref) {
    const element = latestElements.find((item) => item.ref === ref || item.ref === `s${ref}`);
    if (!element) throw new Error("That ref is not in the latest snapshot.");
    const marginX = Math.max(18, element.w * 0.25);
    const marginY = Math.max(14, element.h * 0.3);
    return pad({
      x: element.x - marginX,
      y: element.y - marginY,
      width: element.w + marginX * 2,
      height: element.h + marginY * 2,
    });
  }
  const cell = String(args.cell ?? "").trim();
  if (cell) {
    const parsed = parseCell(cell);
    if (!parsed) throw new Error(`“${cell}” is not a cell.`);
    const width = frame.width / 3;
    const height = frame.height / 3;
    const centreX = frame.x + ((parsed.column + 0.5) / COLS) * frame.width;
    const centreY = frame.y + ((parsed.row + 0.5) / ROWS) * frame.height;
    return pad({
      x: centreX - width / 2,
      y: centreY - height / 2,
      width,
      height,
    });
  }
  const point = await resolvePoint(args);
  const width = Math.min(frame.width, (num(args.width) ?? 0.3) * frame.width);
  const height = Math.min(frame.height, (num(args.height) ?? 0.24) * frame.height);
  return pad({
    x: point.x - width / 2,
    y: point.y - height / 2,
    width,
    height,
  });
}

/* ── actions ──────────────────────────────────────────────────────────── */

async function pressElement(element: ScreenElement | undefined): Promise<boolean> {
  if (!element?.path) return false;
  try {
    await invoke<string>("screen_press", { path: element.path });
    return true;
  } catch {
    return false;
  }
}

/**
 * Presses a control from the last tree by its public ref (`s12`) or by a raw
 * dot path (`0.1.2`). AXPress runs first; when that is not possible the centre
 * of the control's rectangle is clicked as a fallback. The detail string is a
 * receipt the model can report.
 */
export async function pressScreenRef(ref: string): Promise<{ ok: boolean; detail: string }> {
  const raw = ref.trim();
  try {
    if (/^\d+(\.\d+)*$/.test(raw)) {
      const out = await invoke<string>("screen_press", { path: raw });
      return { ok: true, detail: out || `AXPress ran on path ${raw}.` };
    }
    const element = latestElements.find((item) => item.ref === raw || item.ref === `s${raw}`);
    if (!element) {
      if (/^s?\d+$/.test(raw)) {
        try {
          const out = await invoke<string>("screen_press", { path: raw });
          return { ok: true, detail: out || `AXPress ran on ${raw}.` };
        } catch {
          /* fall through to the stale-ref message */
        }
      }
      return { ok: false, detail: `Ref ${raw} is not in the last tree. Call app_bridge see again and use a fresh ref.` };
    }
    if (element.path) {
      try {
        const out = await invoke<string>("screen_press", { path: element.path });
        return { ok: true, detail: out || `AXPress ran on ${element.ref} (${element.role} “${element.title}”).` };
      } catch {
        /* try the coordinate fallback below */
      }
    }
    if (element.w > 2 && element.h > 2) {
      const x = element.x + element.w / 2;
      const y = element.y + element.h / 2;
      await invoke("screen_click", { x, y, button: "left", count: 1 });
      return {
        ok: true,
        detail: `Direct press was not available; clicked the centre of ${element.ref} (${element.role} “${element.title}”) at ${Math.round(x)},${Math.round(y)}.`,
      };
    }
    return { ok: false, detail: `Could not press ${element.ref} (${element.role} “${element.title}”): no accessibility path and no usable bounds.` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Sets a text control's value by ref, focusing it first. */
export async function setScreenRefText(ref: string, text: string): Promise<{ ok: boolean; detail: string }> {
  const raw = ref.trim();
  const element = latestElements.find((item) => item.ref === raw || item.ref === `s${raw}`);
  const path = /^\d+(\.\d+)*$/.test(raw) ? raw : element?.path;
  if (!path) {
    return { ok: false, detail: `Ref ${raw} is not a text control in the last tree. Call app_bridge see again.` };
  }
  try {
    await invoke("screen_focus_element", { path }).catch(() => {});
    await invoke("screen_set_text", { path, text });
    return { ok: true, detail: `Set the value of ${raw} to “${text.slice(0, 80)}” through accessibility.` };
  } catch (error) {
    return {
      ok: false,
      detail: `Could not set ${raw}: ${error instanceof Error ? error.message : String(error)} Click the field, then type without a ref.`,
    };
  }
}

/**
 * Brings the window's app to the front before a keystroke.
 *
 * Synthesised keys go to whatever is key. If the user opened the card from
 * Lantas, that can be Lantas itself, and the text would land in the chat
 * instead of the app being worked on. A click normally does this, but typing
 * without a target does not.
 */
function sameApp(a: string, b: string): boolean {
  const clean = (value: string) => value.trim().toLowerCase().replace(/\.app$/, "");
  const left = clean(a);
  const right = clean(b);
  return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)));
}

async function activateTargetApp(): Promise<void> {
  const target = latestApp;
  // No app was opened, focused or seen yet: read the front app once so keys
  // land where the user looks. If the read fails, leave focus alone.
  if (!target) {
    try {
      await readScreenTree();
    } catch {
      /* keep the current app */
    }
    return;
  }
  // readScreenTree moves latestApp to the front app. Compare first: an app
  // that is already in front must not be opened again, because `open -a`
  // on TextEdit adds another blank document and steals the text.
  try {
    const tree = await readScreenTree();
    if (tree.app && sameApp(tree.app, target)) {
      latestApp = target;
      return;
    }
  } catch {
    /* read failed: raise the target below */
  }
  try {
    await focusScreenApp(target);
    latestApp = target;
  } catch {
    /* the keys still go to the current app */
  }
}

/**
 * Makes sure the app opened or remembered for this turn is in front before
 * keys or text are sent. A no-op when it is already front, so it never opens
 * a second blank document in TextEdit.
 */
export async function ensureScreenTargetApp(): Promise<void> {
  await activateTargetApp();
}

async function focusElement(element: ScreenElement | undefined): Promise<boolean> {
  if (!element?.path) return false;
  try {
    await invoke("screen_focus_element", { path: element.path });
    return true;
  } catch {
    return false;
  }
}

/**
 * The model-facing implementation of the `screen` tool. `mode` is `control`
 * while the card's Control switch is on and `read` when the user only wants
 * questions answered.
 */
export interface DryRunTarget {
  x: number;
  y: number;
  w?: number;
  h?: number;
  label?: string;
}

/**
 * OpenMausBot's cua-driver tool names mapped onto Lantas screen actions.
 * Names come from vendor/openmausbot/electron/fixtures/cua-driver-lent-tool-schemas.json
 * (bring_to_front, hotkey, press_key, type_text, move_cursor, get_desktop_state, …).
 */
const CUA_ACTION_ALIASES: Record<string, string> = {
  bring_to_front: "focus",
  get_desktop_state: "snapshot",
  get_browser_state: "snapshot",
  get_window_state: "snapshot",
  get_accessibility_tree: "snapshot",
  get_screen_size: "snapshot",
  check_permissions: "snapshot",
  hotkey: "key",
  press_key: "key",
  type_text: "type",
  move_cursor: "cursor",
  get_cursor_position: "cursor",
  get_agent_cursor_state: "cursor",
  launch_app: "open",
  list_apps: "apps",
  list_windows: "windows",
};

export function normalizeScreenAction(raw: string): string {
  const key = raw.trim().toLowerCase();
  return CUA_ACTION_ALIASES[key] ?? key;
}

export async function runScreenAction(
  args: Record<string, unknown>,
  options: {
    vision: boolean;
    mode: "control" | "read" | "input" | "files";
    task?: string;
    /** Shows a draggable ghost box before a pointer action and returns the adjusted aim. */
    dryRun?: (
      action: string,
      target: DryRunTarget,
    ) => Promise<{ x?: number; y?: number; cancelled?: boolean } | null>;
  },
): Promise<ScreenResult> {
  const requestedAction = String(args.action ?? "snapshot").trim().toLowerCase();
  let action = normalizeScreenAction(requestedAction);
  // Models often say “open_folder”, “open_directory” or “find_folder”. Treat
  // them as the real open and Finder-search actions instead of failing with
  // “Unknown screen action”.
  let openAsFolder = false;
  if (["open_folder", "open_dir", "open_directory", "open_in_finder"].includes(action)) {
    action = "open";
    openAsFolder = true;
  } else if (["open_app", "open_application", "launch_app", "launch"].includes(action)) {
    action = "open";
  } else if (["find_folder", "search_folders", "folders", "find", "search"].includes(action)) {
    action = "files";
  }
  // Models often ask to "look", "view", "peek" or "inspect" a screen or a
  // file. Those are plain reads: a path reads that file, no path looks at the
  // whole screen. Treating them as unknown actions made them fall through to
  // "Unknown screen action" or trip the permission deny-all rule.
  const hasFilePath = Boolean(args.path ?? args.file ?? args.from ?? args.folder ?? args.dir);
  if (action === "look" || action === "view" || action === "peek") {
    action = hasFilePath ? "read" : "snapshot";
  } else if (action === "inspect" && hasFilePath) {
    action = "read";
  }
  const resource = `screen ${requestedAction}`;
  const readOnly = [
    "snapshot",
    "see",
    "look",
    "view",
    "peek",
    "windows",
    "wait",
    "info",
    "zoom",
    "desktop",
    "screens",
    "all_windows",
    "files",
    "find_files",
    "search_files",
    "apps",
    "list_apps",
    "installed_apps",
    "highlight",
    "show",
    "point",
    "lasso",
    "draw_lasso",
    "circle_area",
    "draw_around",
    "cursor",
    "cursor_motion",
    "set_cursor",
    // Marks from OpenSkydive and Opensky: circles, boxes, arrows and notes are
    // drawn on the pointer overlay without touching input or focus.
    "annotate",
    "circle",
    "box",
    "arrow",
    "note",
    "clear_marks",
    // The clipboard is text, not the display: copying and reading it works
    // with Screen access or Control off.
    "clipboard",
    "copy_text",
    "paste_text",
    // Opening a document or an app is not driving the window that is already
    // in front, so it stays available when Control is off.
    "open",
    "open_file",
    "open_path",
    "reveal",
    // File work is not screen driving either: creating, reading, renaming,
    // listing, copying, moving and trashing files must not require the pointer
    // switch. Trashing asks the user in a native dialog before it happens.
    "create",
    "new_file",
    "write_file",
    "rename",
    "list",
    "ls",
    "read",
    "read_file",
    "cat",
    "copy",
    "move",
    "duplicate",
    "mkdir",
    "folder",
    "delete",
    "trash",
  ].includes(action);
  // With Screen access off, the chat can still open apps and files: that is
  // not reading the screen, and a request like “open Logi Options” should not
  // need the card at all. Everything that looks at the display stays gated.
  const fileActions = [
    "open",
    "open_file",
    "open_path",
    "focus",
    "activate",
    "switch_app",
    "apps",
    "list_apps",
    "installed_apps",
    "reveal",
    "files",
    "find_files",
    "search_files",
    "clipboard",
    "copy_text",
    "paste_text",
    "copy",
    "move",
    "duplicate",
    "mkdir",
    "folder",
    "create",
    "new_file",
    "write_file",
    "rename",
    "list",
    "ls",
    "read",
    "read_file",
    "cat",
    "delete",
    "trash",
  ];
  // Typing, pressing keys, clicking and scrolling need Accessibility (the
  // Computer control switch), not Screen Recording. An app can be opened and
  // driven in the same turn while Screen access stays off.
  const inputActions = [
    "type",
    "write",
    "fill",
    "set_value",
    "key",
    "press",
    "click",
    "double_click",
    "right_click",
    "scroll",
    "drag",
    "move",
    "hold",
    "hold_key",
    "release",
    "release_key",
    "release_keys",
  ];
  if (options.mode === "files" && !fileActions.includes(action)) {
    if (inputActions.includes(action)) {
      return {
        ok: false,
        summary: "Computer control is off",
        content:
          "Computer control is off, so Lantas cannot press keys, type, click or scroll. Open Settings › Permissions and turn Computer control on. Opening apps, focusing an app and working with files still work without it.",
        resource,
      };
    }
    return {
      ok: false,
      summary: "Screen access is off",
      content:
        "Screen access is off, so the screen cannot be read or controlled. Opening apps, focusing an app and opening, revealing and managing files still work. Ask the user to turn on Screen access for anything that needs to look at the display.",
      resource,
    };
  }
  if (
    options.mode === "input" &&
    !fileActions.includes(action) &&
    !inputActions.includes(action) &&
    !["wait", "sleep"].includes(action)
  ) {
    return {
      ok: false,
      summary: "Screen access is off",
      content:
        "Screen access is off, so Lantas cannot look at the display. Opening apps and files, and typing, pressing keys, clicking and scrolling, still work with Computer control on. Turn on Screen access in Settings › Permissions to take snapshots.",
      resource,
    };
  }
  if (options.mode === "read" && !readOnly) {
    return {
      ok: false,
      summary: "Screen control is off",
      content:
        "The Control switch in the screen card is off. You can still read the screen with snapshot; ask the user to turn Control on before clicking, typing, scrolling or switching windows.",
      resource,
    };
  }

  // Anything that posts an event at a point on the display has to get past the
  // card first. Without this, a click on the middle of a page hit the card and
  // the step looked like it did nothing.
  if (["click", "double_click", "right_click", "drag", "scroll", "move"].includes(action)) {
    await passPointerThrough();
    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  try {
    if (action === "info") {
      const [info, capture, control, files] = await Promise.all([
        screenInfo(),
        screenPermission().catch(() => null),
        screenControlAllowed(),
        fileAccess().catch(() => ""),
      ]);
      const recording =
        capture === null
          ? "Screen Recording: unknown (not the desktop app)"
          : capture
            ? "Screen Recording: granted"
            : "Screen Recording: missing — System Settings › Privacy & Security › Screen Recording";
      const accessibility = control
        ? "Accessibility: granted"
        : "Accessibility: missing — System Settings › Privacy & Security › Accessibility";
      return {
        ok: true,
        summary: "Read the display",
        content: [
          `Main display: ${info.width}×${info.height} points at ${info.x},${info.y}. A snapshot sees the whole screen: every visible app, every stacked window, the front window's controls and the whole display as one picture.`,
          recording,
          accessibility,
          files,
          capture === false || !control
            ? "Tell the user exactly which switch is off; Screen Recording is needed to see the screen and Accessibility is needed to click or type. Opening apps and working with files still work without either."
            : "Both permissions are on, so a snapshot can see the whole screen and Control can act anywhere on it.",
        ].join("\n"),
        resource,
      };
    }

    if (
      action === "open" ||
      action === "open_file" ||
      action === "open_path" ||
      action === "reveal"
    ) {
      // `name` is how a model usually opens an app: {"action":"open","name":"Notes"}.
      // A folder request may use folder/dir/directory/query instead of path.
      const target = String(
        args.path ??
          args.file ??
          args.folder ??
          args.dir ??
          args.directory ??
          args.url ??
          args.target ??
          args.name ??
          args.query ??
          "",
      ).trim();
      const app = String(args.app ?? args.application ?? "").trim();
      if (!target && !app) {
        throw new Error(
          'Give the path to open, e.g. {"action":"open","path":"/Users/me/Desktop/report.pdf"} or {"action":"open_folder","folder":"invoices"}, or an app name with {"action":"open","app":"Safari"}. After a files search, pass the path it returned.',
        );
      }
      // A bare name is looked up on disk and with Spotlight, and a folder word
      // is the real folder, so “open the invoices folder on my Desktop” needs
      // no path. Folder requests prefer a directory over a file of that name.
      const wantsFolder = openAsFolder || /\b(folder|directory|dir)\b/i.test(target);
      const resolvedPath = target ? await naturalPath(target, { preferDir: wantsFolder }) : "";
      const revealed = action === "reveal";
      const targetIsDir = resolvedPath ? (await pathKind(resolvedPath)) === "dir" : false;
      let openedAs = resolvedPath || app;
      try {
        openedAs = await openScreenTarget(resolvedPath, {
          reveal: revealed,
          app: app || undefined,
        });
      } catch (first) {
        // A bare name that is not a file in Desktop, Documents or Downloads is
        // usually an app the user said out loud (“open Warp”). Retry it as an
        // app before reporting a failure; `open -a` accepts a loose name.
        let retried = false;
        if (
          !app &&
          !revealed &&
          target &&
          !target.includes("/") &&
          !target.startsWith("~") &&
          !target.includes("://") &&
          !/\.[a-z0-9]{1,6}$/i.test(target)
        ) {
          try {
            openedAs = await openScreenTarget("", { app: target });
            retried = true;
          } catch {
            retried = false;
          }
        }
        if (retried) {
          rememberScreenApp(openedAs);
          await new Promise((resolve) => setTimeout(resolve, 450));
          return {
            ok: true,
            summary: `Opened ${openedAs}`,
            content: `Opened the app ${openedAs}. It is in front now; press keys or type right away, in this same turn (no snapshot needed), or take a snapshot to see it.`,
            resource,
          };
        }
        const error = first;
        const reason = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          summary: `Could not open ${app || resolvedPath || "it"}`,
          content: [
            `macOS refused to open “${resolvedPath || app}”: ${reason}`,
            app
              ? `Check that “${app}” is installed. The name does not have to be exact.`
              : `Lantas looked in the home folder, Desktop, Documents, Downloads, Pictures, Movies, Music and Applications, and Spotlight found no item named “${resolvedPath}”. Ask the user where it is, or call files {"query":"${resolvedPath}"} to search by part of the name. If it is an app, call open with app: {"action":"open","app":"${resolvedPath}"}.`,
          ].join("\n"),
          resource,
        };
      }
      const name = app || openedAs.split("/").filter(Boolean).pop() || openedAs;
      const shownInFinder = revealed || (!app && targetIsDir);
      // The opened app is in front now. Remember it for the next type/key step
      // and drop refs from the old window, so text lands in the new app and
      // not in an app left over from an earlier turn.
      if (!shownInFinder) {
        rememberScreenApp(app || "");
        // A cold start needs a moment before the window takes keys.
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
      return {
        ok: true,
        summary: shownInFinder
          ? `${revealed ? "Revealed" : "Opened"} ${name} in Finder`
          : `${revealed ? "Revealed" : "Opened"} ${name}`,
        content: [
          revealed
            ? `Shown in Finder: ${resolvedPath}`
            : app
              ? `Opened ${app}${resolvedPath ? ` with ${resolvedPath}` : ""}.`
              : targetIsDir
                ? `Finder is showing the folder ${resolvedPath}.`
                : `Opened ${resolvedPath} with its default app.`,
          revealed || (!app && targetIsDir)
            ? "The item is selected in Finder now; a snapshot reads that Finder window."
            : app
              ? `It is in front now. Keep going in this turn: press keys (for example primary+n for a new document) and type with the screen tool or a desktop steps batch. No snapshot is needed to type.`
              : "A snapshot now shows whatever came to the front, so continue with click and type.",
        ].join("\n"),
        resource,
      };
    }

    if (action === "create" || action === "new_file" || action === "write_file") {
      const target = String(args.path ?? args.file ?? args.name ?? "").trim();
      if (!target) {
        throw new Error(
          'Give the path to create, e.g. {"action":"create","path":"~/Desktop/notes.txt","text":"…"}.',
        );
      }
      // No name search here: a search could land on an existing file and this
      // call would replace it. Only folder words and `~` are expanded.
      const resolved = await newPath(target);
      if (!resolved.startsWith("/")) {
        throw new Error(
          `Give a full path or a folder word, so “${target}” lands somewhere known: "~/Desktop/${target}" or "Desktop/${target}".`,
        );
      }
      const text = String(args.text ?? args.content ?? "");
      const made = await writeScreenFile(resolved, text, Boolean(args.append));
      return {
        ok: true,
        summary: `Created ${resolved.split("/").pop()}`,
        content: `${made}.${text ? "" : " The file is empty; call create again with text to fill it."}`,
        resource,
      };
    }

    if (action === "rename") {
      const from = await naturalPath(String(args.from ?? args.path ?? args.source ?? ""));
      const to = String(args.to ?? args.name ?? args.newName ?? "").trim();
      if (!from || !to) {
        throw new Error(
          'Give both the item and the new name, e.g. {"action":"rename","from":"~/Desktop/a.txt","to":"b.txt"}.',
        );
      }
      // A bare new name stays in the item's own folder; a path goes where it
      // says. Resolving it as a search would just find the old file again.
      const slash = from.lastIndexOf("/");
      const dest = to.includes("/")
        ? await newPath(to)
        : `${slash > 0 ? from.slice(0, slash) : ""}/${to}`;
      const made = await renameScreenTarget(from, dest);
      return {
        ok: true,
        summary: `Renamed to ${made.split("/").pop()}`,
        content: `Renamed ${from} to ${made}.`,
        resource,
      };
    }

    if (action === "list" || action === "ls") {
      const target = String(args.path ?? args.folder ?? args.dir ?? "~").trim() || "~";
      const folder = await newPath(target);
      if (!folder.startsWith("/")) {
        throw new Error(
          `“${target}” is not a folder path. Use a folder word like Downloads, or a path like ~/Projects.`,
        );
      }
      const listing = await listScreenFolder(
        folder,
        Math.min(200, Math.max(1, num(args.limit) ?? 60)),
      );
      const entries = listing.entries ?? [];
      const label = listing.path.split("/").filter(Boolean).pop() || listing.path;
      return {
        ok: true,
        summary: `${entries.length} item${entries.length === 1 ? "" : "s"} in ${label}`,
        content: [
          `${listing.path} — ${entries.length} item${entries.length === 1 ? "" : "s"}`,
          ...entries.map(
            (entry) =>
              `${entry.isDir ? "folder" : "file"} ${entry.name}${
                entry.isDir ? "" : ` (${Math.max(1, Math.round(entry.size / 1024))} KB)`
              }`,
          ),
          "Open one with open {\"path\":…}; create, rename, copy, move or duplicate with the matching action.",
        ].join("\n"),
        resource,
      };
    }

    if (action === "apps" || action === "list_apps" || action === "installed_apps") {
      const apps = await listScreenApps();
      return {
        ok: true,
        summary: `${apps.length} app${apps.length === 1 ? "" : "s"} installed`,
        content: apps.length
          ? [
              `Apps installed on this Mac (${apps.length}):`,
              apps.join(", "),
              'Open one with open {"app":"Name"}; loose names like "chrome" or "vscode" also work. list with {"path":"~/Applications"} reads the user Applications folder.',
            ].join("\n")
          : 'No apps were found in /Applications. Try open with the app name, or list {"path":"/Applications"}.',
        resource,
      };
    }

    if (action === "desktop" || action === "screens" || action === "all_windows") {
      const desktop = await readDesktop();
      const image = options.vision ? await desktopImage(desktop) : null;
      const lines = desktop.windows.length
        ? desktop.windows.map(
            (window) =>
              `${window.front ? "• " : "  "}${window.app}${
                window.title ? ` — “${window.title}”` : ""
              } — ${Math.round(window.w)}×${Math.round(window.h)} at ${Math.round(
                window.x,
              )},${Math.round(window.y)}`,
          )
        : ["No normal windows are on screen."];
      return {
        ok: true,
        summary: `${desktop.windows.length} windows on screen`,
        content: [
          `The whole display is ${Math.round(desktop.display.width)}×${Math.round(
            desktop.display.height,
          )} points at ${Math.round(desktop.display.x)},${Math.round(desktop.display.y)}.`,
          `Windows, front to back (${desktop.windows.length}):`,
          ...lines,
          image
            ? `A labelled picture of the whole display is attached. All ${desktop.windows.length} windows are in that one picture, outlined and named; the front window is green.`
            : "This model cannot see images, so the list above is the whole picture.",
        ].join("\n"),
        resource,
        ...(image ? { images: [image] } : {}),
      };
    }

    if (action === "windows" || action === "switch_window" || action === "list_windows") {
      const result = await readScreenWindows();
      const lines = result.windows.length
        ? result.windows.map(
            (window) =>
              `${window.focused ? "• " : ""}${window.app} — “${window.title}” at ${window.x},${window.y} ${window.w}×${window.h}${window.minimized ? " (minimized)" : ""}`,
          )
        : ["No windows were exposed by the frontmost app."];
      return {
        ok: true,
        summary: `${result.windows.length} window${result.windows.length === 1 ? "" : "s"}`,
        content: [`Frontmost app: ${result.app}`, ...lines].join("\n"),
        resource,
      };
    }

    if (action === "focus" || action === "activate" || action === "switch_app") {
      const app = String(args.app ?? args.application ?? "").trim();
      if (!app) throw new Error("An app name is required.");
      const window = args.window ? String(args.window) : undefined;
      // `open -a` accepts a loose name and launches the app when it is not
      // running. Fall back to the AX focus path only when that fails.
      let opened = false;
      try {
        await openScreenTarget("", { app });
        opened = true;
      } catch {
        opened = false;
      }
      if (!opened || window) await focusScreenApp(app, window);
      rememberScreenApp(app);
      await new Promise((resolve) => setTimeout(resolve, 320));
      const seen = await observe(options.vision, `Focused ${app}${window ? ` — ${window}` : ""}.`);
      return {
        ok: true,
        summary: `Focused ${app}`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "wait" || action === "sleep") {
      const ms = Math.min(8_000, Math.max(80, num(args.ms ?? args.timeoutMs) ?? 600));
      await new Promise((resolve) => setTimeout(resolve, ms));
      const seen = await observe(options.vision, `Waited ${ms} ms.`);
      return {
        ok: true,
        summary: `Waited ${ms} ms`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    // "read" means two things: read the screen, or read a file. A path makes
    // it the file action below; without one it is a snapshot. The old order
    // took every "read" here, so reading a file returned the screen instead.
    const readingFile =
      action === "read" && Boolean(args.path ?? args.file ?? args.from);
    if (action === "snapshot" || action === "see" || (action === "read" && !readingFile)) {
      // A snapshot returns one picture of the whole screen, with every
      // visible app and every stacked window in it.
      const seen = await observe(options.vision, undefined, true);
      return {
        ok: true,
        summary: seen.tree
          ? `${seen.tree.elements.length} controls in ${seen.tree.app || "the front app"}`
          : "Screen read failed",
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "zoom" || action === "inspect") {
      const tree = await readScreenTree().catch(() => null);
      const shot = latestShot ?? (await captureShot());
      if (!shot) throw new Error("No screen picture could be captured. Allow Screen Recording first.");
      const region = await resolveRegion(args, shot);
      const centreX = region.x + region.width / 2;
      const centreY = region.y + region.height / 2;
      const mapping = `Region ${round(region.x)},${round(region.y)} ${round(region.width)}×${round(
        region.height,
      )} inside the whole screen ${shot.width}×${shot.height} at ${shot.x},${shot.y}. To click inside it, pass x/y as fractions of the whole screen: ${(
        (centreX - shot.x) /
        Math.max(1, shot.width)
      ).toFixed(3)}, ${((centreY - shot.y) / Math.max(1, shot.height)).toFixed(3)}.`;

      if (!options.vision) {
        const inside = (tree?.elements ?? []).filter((element) =>
          intersects(
            { x: element.x, y: element.y, width: element.w, height: element.h },
            region,
          ),
        );
        return {
          ok: true,
          summary: `${inside.length} controls in the region`,
          content: [
            `Text-only zoom: the controls inside this region, with exact centres.`,
            mapping,
            ...inside
              .slice(0, 40)
              .map(
                (element) =>
                  `${element.ref} ${element.role.replace(/^AX/, "")} “${elementName(element).slice(0, 100)}” — centre ${round(
                    element.x + element.w / 2,
                  )},${round(element.y + element.h / 2)} (${round(element.w)}×${round(element.h)})`,
              ),
          ].join("\n"),
          resource,
        };
      }

      const image = await annotate(shot, tree, {
        crop: region,
        cols: 8,
        rows: 6,
        zoom: true,
      });
      return {
        ok: true,
        summary: `Zoomed ${round(region.width)}×${round(region.height)}`,
        content: [
          "Attached: a closer look at one region of the whole screen, with its own 8×6 grid.",
          mapping,
          "Use this to read small labels, then act with a ref, a cell from the full snapshot, or the fractions above.",
        ].join("\n"),
        resource,
        ...(image ? { images: [image] } : {}),
      };
    }

    if (action === "mkdir" || action === "folder") {
      const target = String(args.path ?? args.folder ?? args.from ?? "").trim();
      if (!target) {
        throw new Error('Give the folder path to create, e.g. {"path":"~/Desktop/Invoices"}.');
      }
      const folder = await newPath(target);
      if (!folder.startsWith("/")) {
        throw new Error(
          `“${target}” is not a folder path. Use a folder word like Desktop, or a path like ~/Projects.`,
        );
      }
      const made = await createScreenFolder(folder);
      return {
        ok: true,
        summary: `Created ${made.split("/").filter(Boolean).pop() || made}`,
        content: `Created the folder ${made}.`,
        resource,
      };
    }

    // `move` is also the pointer action. It means files only when the call
    // names a source; otherwise it is the pointer move below.
    if (
      (action === "copy" || action === "move" || action === "duplicate") &&
      (action !== "move" || Boolean(args.from ?? args.path ?? args.source))
    ) {
      const from = await naturalPath(String(args.from ?? args.path ?? args.source ?? ""));
      if (!from) {
        throw new Error(
          'Give the file or folder with from (or path), e.g. {"action":"copy","from":"~/Desktop/a.pdf","to":"~/Documents"}.',
        );
      }
      let to = "";
      if (action !== "duplicate") {
        const raw = String(args.to ?? args.destination ?? args.target ?? "").trim();
        if (!raw) throw new Error("Give the destination with to.");
        // A destination is not a name search: expand `~` and folder words
        // first, then find an existing folder only when the name is still bare.
        to = await newPath(raw);
        if (!to.startsWith("/")) to = await naturalPath(raw);
      }
      const made =
        action === "duplicate"
          ? await copyScreenTarget(from, "", true)
          : action === "copy"
            ? await copyScreenTarget(from, to)
            : await moveScreenTarget(from, to);
      const name = made.split("/").filter(Boolean).pop() || made;
      const verb = action === "copy" ? "Copied" : action === "move" ? "Moved" : "Duplicated";
      return {
        ok: true,
        summary: `${verb} as ${name}`,
        content:
          action === "duplicate"
            ? `Made a copy at ${made}.`
            : `${verb} ${from} to ${to}. The result is at ${made}.`,
        resource,
      };
    }

    if (action === "read" || action === "read_file" || action === "cat") {
      const target = await naturalPath(String(args.path ?? args.file ?? args.from ?? ""));
      if (!target) throw new Error("Give the file to read.");
      const file = await readScreenText(
        target,
        Math.min(400_000, Math.max(1_000, num(args.limit) ?? 200_000)),
      );
      return {
        ok: true,
        summary: `Read ${file.path.split("/").filter(Boolean).pop() || file.path}`,
        content: [
          `${file.path} — ${file.size} bytes${file.truncated ? " (first part only)" : ""}`,
          file.text.slice(0, 24_000),
        ].join("\n"),
        resource,
      };
    }

    if (action === "delete" || action === "trash") {
      const target = await naturalPath(String(args.path ?? args.from ?? args.file ?? ""));
      if (!target) throw new Error("Give the item to move to the Trash.");
      const name = target.split("/").filter(Boolean).pop() || target;
      const question = `Move “${name}” to the Trash? You can put it back from the Trash.`;
      let approved = false;
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        const { confirm } = await import("@tauri-apps/plugin-dialog");
        approved = await confirm(question, {
          title: "Lantas",
          kind: "warning",
          okLabel: "Move to Trash",
          cancelLabel: "Keep",
        });
      } else if (typeof window !== "undefined") {
        approved = window.confirm(question);
      }
      if (!approved) {
        return {
          ok: false,
          summary: "Kept the item",
          content: `The user chose not to move ${target} to the Trash. Nothing changed.`,
          resource,
        };
      }
      const trashed = await deleteScreenTarget(target);
      return {
        ok: true,
        summary: `Moved ${name} to the Trash`,
        content: `Moved ${target} to ${trashed}. It can be restored from the Trash.`,
        resource,
      };
    }

    if (action === "shell" || action === "terminal" || action === "run_command") {
      const command = String(args.command ?? args.script ?? "").trim();
      if (!command) throw new Error('Give the command to run, e.g. {"action":"shell","command":"ls ~/Desktop"}.');
      const cwd = args.cwd ? await newPath(String(args.cwd)) : "";
      const result = await runScreenCommand(
        command,
        cwd || undefined,
        Math.min(120_000, Math.max(1_000, num(args.timeoutMs ?? args.timeout_ms) ?? 30_000)),
      );
      const ok = !result.timedOut && result.code === 0;
      return {
        ok,
        summary: result.timedOut
          ? `Timed out: ${command.slice(0, 40)}`
          : `${command.slice(0, 48)}${ok ? "" : ` exited ${result.code ?? "with an error"}`}`,
        content: [
          `$ ${command}`,
          `Working folder: ${result.cwd}`,
          result.timedOut
            ? `The command was stopped after the time limit.${result.output ? `\n${result.output}` : ""}`
            : result.output || "(no output)",
          ok ? "Exited 0." : `Exit code ${result.code ?? "unknown"}.`,
        ].join("\n"),
        resource,
      };
    }

    if (action === "clipboard" || action === "copy_text" || action === "paste_text") {
      const text = args.text ?? args.value;
      if (typeof text === "string" && text.length > 0) {
        const made = await writeScreenClipboard(text);
        return {
          ok: true,
          summary: "Copied to the clipboard",
          content: `${made} Paste it with key {\"action\":\"key\",\"key\":\"v\",\"modifiers\":[\"cmd\"]}.`,
          resource,
        };
      }
      const current = await readScreenClipboard();
      return {
        ok: true,
        summary: current ? `Clipboard has ${current.length} characters` : "Clipboard is empty",
        content: current
          ? current.slice(0, 8_000)
          : "The clipboard is empty. Put text on it with {\"action\":\"clipboard\",\"text\":\"…\"}.",
        resource,
      };
    }

    if (action === "files" || action === "find_files" || action === "search_files") {
      const query = String(
        args.query ?? args.name ?? args.text ?? args.folder ?? args.dir ?? args.target ?? "",
      ).trim();
      if (!query) throw new Error("A file name or part of one is required.");
      const limit = Math.min(40, Math.max(1, num(args.limit) ?? 24));
      const root = args.root ? String(args.root) : undefined;
      const found = await searchScreenFiles(query, root, limit);
      const shownFiles: Array<{ path: string; name: string; dir: string; kind: string; size?: number }> = [];
      const labelled: string[] = [];
      for (const file of found) {
        const parts = file.path.split("/").filter(Boolean);
        const name = parts.pop() ?? file.name;
        const dir = parts.length ? `/${parts.join("/")}` : "/";
        let kind = file.kind ?? "";
        if (!kind) {
          const detected = await pathKind(file.path);
          kind = detected === "dir" ? "folder" : detected === "file" ? "file" : "item";
        }
        shownFiles.push({
          path: file.path,
          name,
          dir,
          kind,
          ...(typeof file.size === "number" ? { size: file.size } : {}),
        });
        labelled.push(
          `${kind === "app" ? "app" : kind === "folder" ? "folder" : "file"} ${file.name} — ${file.path}${file.matched === "content" ? " (matched inside the file)" : ""}`,
        );
      }
      const words =
        query
          .replace(
            /\b(find|locate|search|look|for|my|the|a|an|file|files|folder|on|in|computer|mac|please|me|this|that)\b/gi,
            " ",
          )
          .replace(/\s+/g, " ")
          .trim() || query;
      const caption = found.length
        ? `Found ${found.length} item${found.length === 1 ? "" : "s"} matching “${words}”${
            shownFiles.some(
              (item) =>
                item.dir.startsWith("/Users") &&
                (item.dir.endsWith("/Documents") || item.dir.endsWith("/Downloads")),
            )
              ? ", including in Documents and Downloads"
              : ""
          }.`
        : undefined;
      return {
        ok: true,
        summary: found.length
          ? `Searched this Mac for “${query}” · ${found.length} item${found.length === 1 ? "" : "s"}`
          : `Searched this Mac for “${query}” · no match`,
        content: found.length
          ? [
              `Items matching “${query}” (searched this Mac directly; no Finder window was opened):`,
              ...labelled,
              'Clicking the card opens an item. To open one, call screen with {"action":"open","path":"<path>"}. Ask before deleting or moving one.',
            ].join("\n")
          : "Spotlight and a folder walk found nothing. Try a shorter word, a different part of the name, or leave out root to search the whole home folder.",
        resource,
        showcase: found.length
          ? ({
              kind: "files",
              title: `${found.length} item${found.length === 1 ? "" : "s"}`,
              source: root ? root.split("/").filter(Boolean).pop() || "This Mac" : "This Mac",
              caption,
              files: shownFiles.slice(0, 24),
              total: found.length,
            } as unknown as Showcase)
          : undefined,
      };
    }


    if (action === "cursor" || action === "cursor_motion" || action === "set_cursor") {
      const next = setCursorMotion(parseCursorMotionArgs(args));
      const description = describeCursorMotion(next);
      return {
        ok: true,
        summary: `Cursor motion: ${description}`,
        content: `The blue agent pointer now moves with ${description}. Native pointer moves and clicks follow the same signature_arc curve with the 600 ms steady floor. Styles: signature_arc (default), spring_settle, magnetic, comet_swoop, adaptive, classic. Timing: steady (default, 600 ms floor), calm (750 ms floor), relaxed (450 ms floor), native, fitts, fixed, deliberate. Effects: trail, glow, magnet, ripple, squish take "on", "off" or "default". Setting it changes only the visual pointer, not which controls are clicked.`,
        resource,
      };
    }

    if (action === "highlight" || action === "show" || action === "point") {
      const point = await resolvePoint(args);
      const label = String(args.label ?? point.label ?? "").slice(0, 80);
      const ms = Math.min(10_000, Math.max(600, num(args.ms) ?? 2_600));
      await showScreenCursor(point, { label, w: point.element?.w, h: point.element?.h });
      // One timer: a second point must not be hidden early by the first one's
      // pending timer.
      if (pointTimer) window.clearTimeout(pointTimer);
      pointTimer = window.setTimeout(() => void hideScreenCursor(), ms);
      return {
        ok: true,
        summary: label ? `Pointed at ${label}` : "Pointed at the screen",
        content: `A blue pointer is on the user's display at ${round(point.x)},${round(
          point.y,
        )}${label ? ` labelled “${label}”` : ""} for ${Math.round(ms / 1000)}s. Says what you mean without moving focus.`,
        resource,
      };
    }

    if (
      action === "lasso" ||
      action === "draw_lasso" ||
      action === "circle_area" ||
      action === "draw_around"
    ) {
      const label = String(args.label ?? args.prompt ?? "").trim();
      const { pickScreenLasso } = await import("./safety");
      const { drawLassoOnScreen, playActivationFx } = await import("./live/overlay");
      const picked = await pickScreenLasso(label || "Draw a loop around what you mean.");
      if (!picked) {
        return {
          ok: false,
          summary: "No area circled",
          content:
            "The user cancelled the loop without selecting anything. Ask what to do next instead of guessing a target.",
          resource,
        };
      }
      await playActivationFx({ kind: "draw" });
      await drawLassoOnScreen(picked.points);
      const [fx, fy, fw, fh] = picked.fractions;
      return {
        ok: true,
        summary: "Circled an area on screen",
        content: `The user drew a loop around a screen area. Bounding box on the whole display (top-left origin): x=${fx.toFixed(3)}, y=${fy.toFixed(3)}, width=${fw.toFixed(3)}, height=${fh.toFixed(3)} as fractions of the screen; in screen pixels left=${round(picked.region.x)}, top=${round(picked.region.y)}, width=${round(picked.region.width)}, height=${round(picked.region.height)}. The loop stays visible for a few seconds. Take a fresh snapshot to see what is inside it.`,
        resource,
      };
    }

    if (
      action === "annotate" ||
      action === "circle" ||
      action === "box" ||
      action === "arrow" ||
      action === "note" ||
      action === "clear_marks"
    ) {
      if (action === "clear_marks") {
        await clearAnnotations();
        return {
          ok: true,
          summary: "Cleared screen marks",
          content:
            "Removed every ring, box, arrow and note Lantas drew on the screen. Calls, clicks and typed text are unchanged. Use highlight or point to show one spot, or circle, box, arrow and note to draw marks.",
          resource,
        };
      }
      const kindRaw = action === "annotate" ? String(args.kind ?? "circle").trim().toLowerCase() : action;
      const kinds: AnnotationKind[] = ["circle", "box", "arrow", "point", "note"];
      if (!kinds.includes(kindRaw as AnnotationKind)) {
        throw new Error('Use annotate with kind "circle", "box", "arrow", "point" or "note".');
      }
      const kind = kindRaw as AnnotationKind;
      const info = await screenInfo();
      if (!(info.width > 1) || !(info.height > 1)) {
        throw new Error("Lantas cannot read the display size.");
      }
      const text = String(args.label ?? args.text ?? args.note ?? "").slice(0, 80).trim();
      if (kind === "note" && !text) throw new Error("A note needs some text.");
      const fractionOf = (x: number, y: number, w?: number, h?: number): AnnotationTarget => ({
        x: (x - info.x) / info.width,
        y: (y - info.y) / info.height,
        ...(w && h && w > 1 && h > 1 ? { w: w / info.width, h: h / info.height } : {}),
      });
      const elementFor = (value: string, byRef: boolean): ScreenElement | undefined => {
        const needle = value.trim().toLowerCase();
        if (!needle) return undefined;
        if (byRef) {
          return latestElements.find((item) => item.ref === value.trim() || item.ref === `s${value.trim()}`);
        }
        return latestElements.find((item) => `${item.title} ${item.value}`.toLowerCase().includes(needle));
      };
      let start: AnnotationTarget | undefined;
      const startRef = String(args.ref ?? "").trim();
      const startTarget = String(args.target ?? args.element ?? "").trim();
      const startElement = elementFor(startRef, true) ?? elementFor(startTarget, false);
      if (startElement) {
        start = fractionOf(
          startElement.x + startElement.w / 2,
          startElement.y + startElement.h / 2,
          startElement.w,
          startElement.h,
        );
      } else if (
        args.x !== undefined ||
        args.y !== undefined ||
        args.cell !== undefined ||
        args.screenX !== undefined ||
        args.screenY !== undefined ||
        args.previewX !== undefined
      ) {
        const point = await resolvePoint(args);
        start = fractionOf(point.x, point.y, point.element?.w, point.element?.h);
      }
      let end: AnnotationTarget | undefined;
      if (kind === "arrow") {
        const endRef = String(args.endRef ?? "").trim();
        const endTarget = String(args.endTarget ?? "").trim();
        const endElement = elementFor(endRef, true) ?? elementFor(endTarget, false);
        if (endElement) {
          end = fractionOf(endElement.x + endElement.w / 2, endElement.y + endElement.h / 2);
        } else {
          const endX = num(args.endX ?? args.toX);
          const endY = num(args.endY ?? args.toY);
          if (endX !== null && endY !== null) {
            const fx = endX > 1 ? endX / 1000 : endX;
            const fy = endY > 1 ? endY / 1000 : endY;
            end = { x: Math.min(1, Math.max(0, fx)), y: Math.min(1, Math.max(0, fy)) };
          }
        }
        if (!end) {
          throw new Error(
            "An arrow needs a destination: endRef, endTarget, or endX and endY as whole-screen fractions (0–1, or the 0–1000 grid).",
          );
        }
      }
      if (kind !== "note" && !start) {
        throw new Error(
          'Name a target with ref, target, cell or x and y (whole-screen fractions), or use note for a text card with no target.',
        );
      }
      await annotateOnScreen([
        {
          id: nextMarkId(),
          kind,
          ...(start ? { start: { ...start, ...(text ? { label: text } : {}) } } : {}),
          ...(end ? { end } : {}),
          ...(text ? { text } : {}),
        },
      ]);
      const summary = kind === "arrow" ? "Drew an arrow" : `Drew a ${kind}`;
      return {
        ok: true,
        summary,
        content: `Lantas drew a ${kind}${text ? ` labelled “${text}”` : ""} on the user's display for a few seconds. It does not click or move focus. Screenshots hide Lantas marks, so take a fresh snapshot if you need the screen again.`,
        resource,
      };
    }

    if (action === "move") {
      // A pointer move is screen driving. "move" is allowed without Control
      // only for files, which the earlier branch already handled.
      if (options.mode !== "control") {
        return {
          ok: false,
          summary: "Screen control is off",
          content:
            "Moving the pointer needs Computer control. Ask the user to turn it on, or use highlight to point at something without moving the pointer.",
          resource,
        };
      }
      const point = await resolvePoint(args);
      const shown = showScreenCursor(point, {
        label: point.label,
        w: point.element?.w,
        h: point.element?.h,
      });
      await moveScreenPointer(point.x, point.y);
      await shown;
      await new Promise((resolve) => setTimeout(resolve, 90));
      return {
        ok: true,
        summary: `Moved to ${round(point.x)},${round(point.y)}`,
        content: `Moved the pointer to ${round(point.x)},${round(point.y)}.`,
        resource,
      };
    }

    if (action === "click" || action === "double_click" || action === "right_click") {
      // A ref or visible text needs the accessibility tree. Read it now when no
      // snapshot has run yet, so the first click by name lands without a retry.
      const namedRef = String(args.ref ?? "").trim();
      const namedTarget = String(args.target ?? args.element ?? "").trim().toLowerCase();
      if (namedRef || namedTarget) {
        const hasTree = latestElements.length > 0;
        const refMissing =
          Boolean(namedRef) &&
          !latestElements.some((item) => item.ref === namedRef || item.ref === `s${namedRef}`);
        const targetMissing =
          Boolean(namedTarget) &&
          !latestElements.some((item) => `${item.title} ${item.value} ${item.role}`.toLowerCase().includes(namedTarget));
        if (!hasTree || refMissing || targetMissing) await readScreenTree().catch(() => null);
      }
      const point = await resolvePoint(args);
      if (options.dryRun) {
        const verdict = await options.dryRun(action.replace("_", " "), {
          x: point.x,
          y: point.y,
          ...(point.element?.w ? { w: point.element.w } : {}),
          ...(point.element?.h ? { h: point.element.h } : {}),
          ...(point.label ? { label: point.label } : {}),
        });
        if (!verdict || verdict.cancelled || typeof verdict.x !== "number" || typeof verdict.y !== "number") {
          return {
            ok: false,
            summary: "Dry run cancelled",
            content: "The user cancelled this action in the dry-run preview. Do not retry unless they ask.",
            resource,
          };
        }
        point.x = verdict.x;
        point.y = verdict.y;
      }
      const button = action === "right_click" ? "right" : String(args.button ?? "left");
      const count = action === "double_click" ? 2 : Math.min(3, Math.max(1, num(args.count) ?? 1));
      const cursorOptions = {
        label: point.label,
        w: point.element?.w,
        h: point.element?.h,
      };
      // Moves the real cursor to the point, then shows a bubble around it.
      await showScreenCursor(point, cursorOptions);
      // The press is stamped so the ripple shows when the click actually lands.
      await new Promise((resolve) => setTimeout(resolve, 40));
      await showScreenCursor(point, { ...cursorOptions, down: true, hold: true });
      let how = "clicked";
      if (button === "left" && count === 1 && point.element) {
        // Press the control itself when macOS exposes it. This lands even if a
        // tooltip or a floating card covers part of the element.
        if (await pressElement(point.element)) how = "pressed";
        else await clickScreen(point.x, point.y, button, count);
      } else {
        await clickScreen(point.x, point.y, button, count);
      }
      await new Promise((resolve) => setTimeout(resolve, 320));
      const seen = await observe(
        options.vision,
        `${how === "pressed" ? "Pressed" : "Clicked"} ${
          point.label ? `“${point.label}”` : "the screen"
        } at ${round(point.x)},${round(point.y)}${count > 1 ? ` (${count}×)` : ""}.`,
      );
      return {
        ok: true,
        summary: `${how === "pressed" ? "Pressed" : "Clicked"} ${point.label || "the screen"}`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "type" || action === "write" || action === "fill" || action === "set_value") {
      const text = String(args.text ?? args.value ?? "");
      if (!text) throw new Error("Text to type is required.");
      const ref = String(args.ref ?? "").trim();
      const element = ref
        ? latestElements.find((item) => item.ref === ref || item.ref === `s${ref}`)
        : undefined;
      if (!element) await activateTargetApp();
      if (element) await showScreenCursor(
        { x: element.x + element.w / 2, y: element.y + element.h / 2 },
        { label: elementName(element).slice(0, 50), key: "⌨" },
      );
      let how = "typed";
      if (element?.path && (action === "fill" || action === "set_value" || args.replace)) {
        try {
          await invoke("screen_set_text", { path: element.path, text });
          how = "filled";
        } catch {
          // The field refused a direct value (common in web views). Click it so
          // the keystrokes land there instead of in the floating card.
          await clickScreen(element.x + element.w / 2, element.y + element.h / 2);
          await new Promise((resolve) => setTimeout(resolve, 120));
          await typeScreenText(text);
        }
      } else if (element) {
        const focused = await focusElement(element);
        if (!focused) {
          await clickScreen(element.x + element.w / 2, element.y + element.h / 2);
          await new Promise((resolve) => setTimeout(resolve, 140));
        }
        await typeScreenText(text);
      } else {
        await typeScreenText(text);
      }
      if (args.submit || args.enter) {
        await pressScreenKey("Return");
      }
      await new Promise((resolve) => setTimeout(resolve, 260));
      const seen = await observe(
        options.vision,
        `${how === "filled" ? "Filled" : "Typed"} ${text.length} character${
          text.length === 1 ? "" : "s"
        }${args.submit || args.enter ? " and pressed Return" : ""}.`,
      );
      return {
        ok: true,
        summary: `${how === "filled" ? "Filled" : "Typed"} ${text.length} characters`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "key" || action === "press") {
      const key = String(args.key ?? args.name ?? "").trim();
      if (!key) throw new Error("A key name is required.");
      const modifiers = Array.isArray(args.modifiers)
        ? (args.modifiers as unknown[]).map((item) => String(item))
        : [];
      // A shortcut (Cmd+S, Cmd+Tab) has to go to the app being worked on, not
      // to the card. Plain arrows usually follow a click, which already did.
      if (modifiers.length || key.includes("+")) await activateTargetApp();
      if (latestPoint) {
        await showScreenCursor(latestPoint, {
          label: `${modifiers.length ? `${modifiers.join("+")}+` : ""}${key}`,
          key: "⌨",
        });
      }
      await pressScreenKey(key, modifiers);
      await new Promise((resolve) => setTimeout(resolve, 220));
      const seen = await observe(
        options.vision,
        `Pressed ${modifiers.length ? `${modifiers.join("+")}+` : ""}${key}.`,
      );
      return {
        ok: true,
        summary: `Pressed ${key}`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "scroll") {
      const dx = num(args.dx) ?? 0;
      const to = String(args.to ?? args.where ?? "").trim().toLowerCase();
      // “to: bottom” is one page-sized jump instead of a fistful of tiny
      // scrolls. The model knows the page already; it should not crawl it.
      const dy =
        to === "bottom" || to === "end"
          ? 160
          : to === "top" || to === "home"
            ? -160
            : to === "page"
              ? 12
              : to === "half"
                ? 6
                : num(args.dy ?? args.amount ?? args.y) ?? 3;
      // A wheel event lands wherever the pointer already is, not where the
      // model means. Without moving it first, a scroll on a fresh turn can go
      // to another app — or to nothing at all. Aim for the requested target,
      // else the middle of the front window, and move the real pointer there.
      let at: { x: number; y: number } | null = null;
      if (
        args.ref ||
        args.cell ||
        args.screenX !== undefined ||
        (args.target !== undefined && args.x !== undefined)
      ) {
        const point = await resolvePoint(args).catch(() => null);
        if (point) at = { x: point.x, y: point.y };
      }
      if (!at) {
        const shot = latestShot ?? (await captureShot());
        const info = shot ? null : await screenInfo().catch(() => null);
        const frame = frameFor(shot, info);
        at = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
      }
      const shownScroll = showScreenCursor(at, {
        label: dy < 0 ? "Scroll up" : "Scroll down",
        key: "↕",
      });
      await moveScreenPointer(at.x, at.y);
      await shownScroll;
      await scrollScreen(dx, dy);
      await new Promise((resolve) => setTimeout(resolve, 280));
      const seen = await observe(options.vision, `Scrolled ${dy < 0 ? "up" : "down"} ${Math.abs(dy)}.`);
      return {
        ok: true,
        summary: `Scrolled ${dy < 0 ? "up" : "down"}`,
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "drag") {
      const start = await resolvePoint({
        ...(args.fromRef ? { ref: args.fromRef } : {}),
        ...(args.fromCell ? { cell: args.fromCell } : {}),
        ...(args.fromX !== undefined ? { x: args.fromX, y: args.fromY } : {}),
      });
      const end = args.toRef
        ? await resolvePoint({ ref: args.toRef })
        : args.toCell
          ? await resolvePoint({ cell: args.toCell })
          : await resolvePoint({ x: args.toX, y: args.toY });
      if (options.dryRun) {
        const verdict = await options.dryRun("drag", {
          x: start.x,
          y: start.y,
          ...(start.element?.w ? { w: start.element.w } : {}),
          ...(start.element?.h ? { h: start.element.h } : {}),
          label: start.label ?? `drag to ${round(end.x)},${round(end.y)}`,
        });
        if (!verdict || verdict.cancelled || typeof verdict.x !== "number" || typeof verdict.y !== "number") {
          return {
            ok: false,
            summary: "Dry run cancelled",
            content: "The user cancelled this drag in the dry-run preview. Do not retry unless they ask.",
            resource,
          };
        }
        const dx = verdict.x - start.x;
        const dy = verdict.y - start.y;
        start.x = verdict.x;
        start.y = verdict.y;
        end.x += dx;
        end.y += dy;
      }
      const dragOptions = {
        label: start.label,
        w: start.element?.w,
        h: start.element?.h,
      };
      await showScreenCursor(start, { ...dragOptions, down: true });
      await dragScreen(start.x, start.y, end.x, end.y);
      await showScreenCursor(end, {
        label: end.label ?? start.label,
        w: end.element?.w,
        h: end.element?.h,
        instant: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 320));
      const seen = await observe(
        options.vision,
        `Dragged from ${round(start.x)},${round(start.y)} to ${round(end.x)},${round(end.y)}.`,
      );
      return {
        ok: true,
        summary: "Dragged",
        content: seen.content,
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    if (action === "sky") {
      // One call, several steps, one fresh look at the end. The action names
      // follow UI-TARS so a model that knows that format needs no retraining,
      // and plain Lantas coordinates (cell, ref, x/y) work in the same list.
      const raw = Array.isArray(args.steps)
        ? (args.steps as unknown[]).map((step) => String(step)).join("\n")
        : String(args.steps ?? args.command ?? args.script ?? "").trim();
      if (!raw) {
        throw new Error(
          'Lantas needs steps, e.g. {"action":"sky","steps":["click(cell=\\"G4\\")","type(content=\\"hello\\n\\")"]} or ["click(start_box=\'[480,120,560,150]\')"].',
        );
      }
      const parsed = parseSky(raw);
      if (!parsed.actions.length) {
        throw new Error(`No Lantas step could be read: ${parsed.errors[0] ?? "empty list"}.`);
      }

      // Agent S's expectation check: take a cheap fingerprint before the run
      // and compare it with the one the final look brings back.
      const before = await readScreenTree().catch(() => null);
      const beforePrint = skySignature(before);
      const log: string[] = [];
      let failed: string | null = null;
      let finished = false;
      let calledUser = false;
      // Once a step has turned the pointer or sent a key, the target app is
      // already in front. Re-focusing the old app before every type would pull
      // the screen back to where the batch started.
      let interacted = false;

      // Any click or scroll has to get past the floating card first, the same
      // way the single actions do.
      await passPointerThrough();
      await new Promise((resolve) => setTimeout(resolve, 80));

      for (let index = 0; index < parsed.actions.length; index += 1) {
        const step = parsed.actions[index];
        const label = skyStepLabel(step);
        try {
          if (step.kind === "finished") {
            log.push(`${index + 1}. finished()`);
            finished = true;
            break;
          }
          if (step.kind === "call_user") {
            log.push(`${index + 1}. call_user()`);
            calledUser = true;
            break;
          }
          if (step.kind === "wait") {
            await new Promise((resolve) => setTimeout(resolve, step.ms));
            log.push(`${index + 1}. ${label}`);
            continue;
          }
          if (step.kind === "click") {
            const point = await resolvePoint(step as unknown as Record<string, unknown>);
            await showScreenCursor(point, { label: point.label ?? label, down: true });
            await new Promise((resolve) => setTimeout(resolve, 60));
            let how = "clicked";
            if (step.button === "left" && step.count === 1 && point.element) {
              if (await pressElement(point.element)) how = "pressed";
              else await clickScreen(point.x, point.y, "left", 1);
            } else {
              await clickScreen(point.x, point.y, step.button, step.count);
            }
            interacted = true;
            log.push(`${index + 1}. ${how === "pressed" ? "pressed" : label}${point.label && how !== "pressed" ? ` (${point.label})` : ""}`);
            await new Promise((resolve) => setTimeout(resolve, 140));
            continue;
          }
          if (step.kind === "type") {
            if (step.ref) {
              const point = await resolvePoint({ ref: step.ref });
              await showScreenCursor(point, { label: point.label ?? "Type here", key: "⌨" });
              const focused = point.element ? await focusElement(point.element) : false;
              if (!focused && point.element) {
                await clickScreen(point.x, point.y, "left", 1);
                await new Promise((resolve) => setTimeout(resolve, 130));
              }
            } else if (!interacted) {
              await activateTargetApp();
            }
            interacted = true;
            if (step.text) await typeScreenText(step.text);
            if (step.submit) await pressScreenKey("Return");
            log.push(`${index + 1}. ${label}`);
            await new Promise((resolve) => setTimeout(resolve, 140));
            continue;
          }
          if (step.kind === "key") {
            if (!interacted) await activateTargetApp();
            interacted = true;
            if (latestPoint) {
              await showScreenCursor(latestPoint, {
                label: [...step.modifiers, step.key].join("+"),
                key: "⌨",
              });
            }
            await pressScreenKey(step.key, step.modifiers);
            log.push(`${index + 1}. ${label}`);
            await new Promise((resolve) => setTimeout(resolve, 160));
            continue;
          }
          if (step.kind === "scroll") {
            let at: { x: number; y: number } | null = null;
            if (step.ref || step.cell || step.x !== undefined) {
              const point = await resolvePoint(step as unknown as Record<string, unknown>);
              at = { x: point.x, y: point.y };
            }
            if (!at) {
              const shot = latestShot ?? (await captureShot());
              const info = shot ? null : await screenInfo().catch(() => null);
              const frame = frameFor(shot, info);
              at = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
            }
            const shownStep = showScreenCursor(at, { label, key: "↕" });
            await moveScreenPointer(at.x, at.y);
            await shownStep;
            await scrollScreen(step.dx, step.dy);
            log.push(`${index + 1}. ${label}`);
            await new Promise((resolve) => setTimeout(resolve, 180));
            continue;
          }
          if (step.kind === "drag") {
            const start = await resolvePoint(step.from as unknown as Record<string, unknown>);
            const end = await resolvePoint(step.to as unknown as Record<string, unknown>);
            await showScreenCursor(start, { label: start.label ?? "Drag", down: true });
            await dragScreen(start.x, start.y, end.x, end.y);
            await showScreenCursor(end, { label: end.label ?? start.label ?? "Drag", instant: true });
            interacted = true;
            log.push(`${index + 1}. dragged ${round(start.x)},${round(start.y)} → ${round(end.x)},${round(end.y)}`);
            await new Promise((resolve) => setTimeout(resolve, 220));
            continue;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failed = `step ${index + 1} (${label}) failed: ${message}`;
          log.push(`${index + 1}. ${label} — failed`);
          break;
        }
      }

      // Give the window a beat to repaint, then bring back the same kind of
      // look a single action returns: controls, text and (when full) pixels.
      await new Promise((resolve) => setTimeout(resolve, 260));
      const seen = await observe(options.vision);
      const changed = skySignature(seen.tree) !== beforePrint;
      const outcome = failed
        ? `Stopped: ${failed}`
        : calledUser
          ? "The agent asked for the user's help. Ask the user before going on; do not guess."
          : finished
            ? "The agent marked the task finished. Check the look below before telling the user it is done."
            : changed
              ? "Change check: the window changed after the run."
              : "Change check: no visible change. Look at the fresh controls and picture before repeating a step; try a different control or target if nothing moved.";
      const notes = parsed.errors.length
        ? [`Skipped: ${parsed.errors.join(" ")}`]
        : [];
      return {
        ok: !failed,
        summary: failed
          ? "Lantas stopped on a step"
          : calledUser
            ? "Lantas needs the user"
            : finished
              ? "Lantas finished the task"
              : `Lantas ran ${log.length} step${log.length === 1 ? "" : "s"}`,
        content: ["Lantas steps:", ...log, ...notes, outcome, "", seen.content].join("\n"),
        resource,
        ...(seen.images ? { images: seen.images } : {}),
      };
    }

    return {
      ok: false,
      summary: `Unknown screen action ${action}`,
      content:
        "Unknown screen action. Use snapshot, desktop, apps, zoom, windows, focus, click, move, type, fill, key, scroll, drag, highlight, cursor, wait or sky.",
      resource,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      summary: message,
      content: `Screen action failed: ${message}`,
      resource,
    };
  }
}
