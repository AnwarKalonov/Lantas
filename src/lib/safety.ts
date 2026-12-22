/**
 * Safety and control helpers used by the Safety page and the chat loop.
 *
 * Time-travel snapshots, PII masking, the App-to-MCP bridge and wake-on-change
 * live in the Rust `safety` module. This file wraps those calls and holds the
 * browser-side helpers: ghost action boxes, the workflow recorder, hybrid
 * model routing and Context Capsules.
 */

export interface TimelineFile {
  path: string;
  existed: boolean;
  backup: string;
}

export interface TimelineItem {
  id: string;
  kind: string;
  label: string;
  detail?: string;
  at: number;
  screenshot?: string;
  files?: TimelineFile[];
}

export interface PiiMapEntry {
  placeholder: string;
  original: string;
  kind: string;
}

export interface PiiResult {
  text: string;
  map: PiiMapEntry[];
}

function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function invokeSafety<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<T>(name, args);
  } catch {
    return null;
  }
}

/* --------------------------------------------------------- Time-travel --- */

/** Saves a copy of these files before the assistant changes them. */
export async function recordTimeTravel(paths: string[], label: string): Promise<TimelineItem | null> {
  const clean = paths.map((path) => path.trim()).filter(Boolean);
  if (!clean.length) return null;
  return invokeSafety<TimelineItem>("safety_snapshot", { paths: clean, label });
}

/** Adds a click, DOM action or file step to the clickable timeline. Pass
 * `true` to capture the screen, or a path to an existing screenshot. */
export async function recordAction(
  label: string,
  kind = "action",
  detail = "",
  screenshot?: boolean | string,
): Promise<TimelineItem | null> {
  return invokeSafety<TimelineItem>("safety_record_action", {
    label,
    kind,
    detail,
    screenshotPath: screenshot === true ? "__capture__" : screenshot ?? null,
  });
}

export async function loadTimeline(): Promise<TimelineItem[]> {
  const items = await invokeSafety<TimelineItem[]>("safety_timeline", {});
  return Array.isArray(items) ? items : [];
}

export async function rewindTo(id: string): Promise<string> {
  const result = await invokeSafety<string>("safety_rewind", { id });
  return result ?? "Rewind needs the desktop app.";
}

/** Rewinds the workspace to the state right after Step N; newer steps are undone and removed. */
export async function rewindToStep(step: number): Promise<string> {
  const result = await invokeSafety<string>("safety_rewind_to", { step });
  return result ?? "Rewind needs the desktop app.";
}

/** Loads a stored timeline screenshot as a data URL for the replay viewer. */
export async function loadTimelineShot(path: string): Promise<string | null> {
  if (!path) return null;
  return invokeSafety<string>("safety_shot_data", { path });
}

/* ----------------------------------------------------- Clean-room PII --- */

const SECRET_PREFIXES = ["sk-ant-", "sk-", "ghp_", "gho_", "github_pat_", "AKIA", "xoxb-", "xoxp-", "AIza", "Bearer ", "eyJ"];

function isPlaceholderToken(value: string): boolean {
  return /^\[[A-Z0-9_]+\]$/.test(value.trim());
}

function scrubLocal(text: string): PiiResult {
  let out = text;
  const map: PiiMapEntry[] = [];
  const add = (placeholder: string, original: string, kind: string) => {
    map.push({ placeholder, original, kind });
    return placeholder;
  };
  // Label masking runs first so "password: hunter2" never wraps a secret
  // placeholder in a second placeholder.
  out = out.replace(/((?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*)(\S+)/gi, (_all, head: string, value: string) => {
    if (isPlaceholderToken(value)) return `${head}${value}`;
    const placeholder = `[PASSWORD_${map.length + 1}]`;
    map.push({ placeholder, original: value, kind: "password" });
    return `${head}${placeholder}`;
  });
  for (const prefix of SECRET_PREFIXES) {
    let index = 0;
    while (index < out.length) {
      const at = out.indexOf(prefix, index);
      if (at < 0) break;
      let end = at + prefix.length;
      while (end < out.length && /[A-Za-z0-9_.+/\-]/.test(out[end] ?? "") && end - at < 160) end += 1;
      const token = out.slice(at, end);
      if (token.length > prefix.length + 4) {
        const placeholder = add(`[SECRET_${map.length + 1}]`, token, "secret");
        out = out.slice(0, at) + placeholder + out.slice(end);
        index = at + placeholder.length;
      } else {
        index = end;
      }
    }
  }
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*-----/g, (match) => {
    const placeholder = `[PRIVATE_KEY_${map.length + 1}]`;
    map.push({ placeholder, original: match, kind: "private_key" });
    return placeholder;
  });
  out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (match) => {
    if (match === "127.0.0.1" || match === "0.0.0.0") return match;
    const placeholder = `[IP_${map.length + 1}]`;
    map.push({ placeholder, original: match, kind: "ip" });
    return placeholder;
  });
  out = out.replace(/\/Users\/([^/\s]+)\//g, (_all, user: string) => {
    if (!user || user.includes("[")) return _all;
    let entry = map.find((item) => item.kind === "user" && item.original === user);
    if (!entry) {
      entry = { placeholder: `[USER_${map.length + 1}]`, original: user, kind: "user" };
      map.push(entry);
    }
    return `/Users/${entry.placeholder}/`;
  });
  out = out.replace(/(\b(?:my name is|name:|contact|signed,|signed by)\s+)([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g, (_all, head: string, name: string) => {
    const placeholder = `[NAME_${map.length + 1}]`;
    map.push({ placeholder, original: name, kind: "name" });
    return `${head}${placeholder}`;
  });
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (match) => {
    const placeholder = `[EMAIL_${map.length + 1}]`;
    map.push({ placeholder, original: match, kind: "email" });
    return placeholder;
  });
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, (match) => {
    if (match.replace(/\D/g, "").length < 13) return match;
    const placeholder = `[CARD_${map.length + 1}]`;
    map.push({ placeholder, original: match, kind: "card" });
    return placeholder;
  });
  out = out.replace(/(?<!\d)(?:\+?\d[\d .()-]{8,}\d)(?!\d)/g, (match) => {
    if (match.replace(/\D/g, "").length < 10) return match;
    const placeholder = `[PHONE_${map.length + 1}]`;
    map.push({ placeholder, original: match, kind: "phone" });
    return placeholder;
  });
  return { text: out, map };
}

export function restorePiiText(text: string, map: PiiMapEntry[]): string {
  let out = text;
  for (const entry of map) {
    if (entry.placeholder && entry.original && !isPlaceholderToken(entry.original)) {
      out = out.split(entry.placeholder).join(entry.original);
    }
  }
  return out;
}

/** Masks sensitive strings with placeholders before a cloud prompt. */
export async function scrubPii(text: string): Promise<PiiResult> {
  const native = await invokeSafety<PiiResult>("safety_scrub_text", { text });
  return native ?? scrubLocal(text);
}

/** Puts the real values back into the model answer on this computer. */
export async function restorePii(text: string, map: PiiMapEntry[]): Promise<string> {
  if (!map.length) return text;
  const native = await invokeSafety<string>("safety_restore_text", { text, map });
  return native ?? restorePiiText(text, map);
}

/**
 * Pixelates a screenshot before it leaves the Mac in clean-room mode. The
 * whole image is reduced so no visible text, key or personal detail survives.
 */
export async function scrubImageForCloud(
  image: import("./providers").ChatImage,
  blockSize = 22,
): Promise<import("./providers").ChatImage> {
  if (typeof document === "undefined") return image;
  try {
    const img = new Image();
    const loaded = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image load failed"));
    });
    img.src = `data:${image.mime};base64,${image.data}`;
    await loaded;
    const width = img.naturalWidth || 1;
    const height = img.naturalHeight || 1;
    const smallW = Math.max(8, Math.round(width / Math.max(8, blockSize)));
    const smallH = Math.max(8, Math.round(height / Math.max(8, blockSize)));
    const small = document.createElement("canvas");
    small.width = smallW;
    small.height = smallH;
    const sctx = small.getContext("2d");
    if (!sctx) return image;
    sctx.drawImage(img, 0, 0, smallW, smallH);
    const full = document.createElement("canvas");
    full.width = smallW;
    full.height = smallH;
    const fctx = full.getContext("2d");
    if (!fctx) return image;
    fctx.drawImage(small, 0, 0);
    const dataUrl = full.toDataURL("image/png");
    return { mime: "image/png", data: dataUrl.split(",")[1] ?? "" };
  } catch {
    // If the image cannot be decoded, send a harmless transparent pixel.
    return {
      mime: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    };
  }
}

export async function scrubImagesForCloud(
  images: import("./providers").ChatImage[] | undefined,
): Promise<import("./providers").ChatImage[] | undefined> {
  if (!images?.length) return images;
  return Promise.all(images.map((image) => scrubImageForCloud(image)));
}

const CLEAN_ROOM_KEY = "lantas.safety.cleanroom";

export function cleanRoomEnabled(): boolean {
  try {
    return localStorage.getItem(CLEAN_ROOM_KEY) === "1";
  } catch {
    return false;
  }
}

export function setCleanRoom(enabled: boolean): void {
  try {
    localStorage.setItem(CLEAN_ROOM_KEY, enabled ? "1" : "0");
  } catch {
    /* storage is optional */
  }
}

/* ----------------------------------------------------- App-to-MCP bridge --- */

export interface AppBridgeState {
  ok: boolean;
  platform?: string;
  app?: string;
  bundleId?: string;
  window?: string;
  accessibility?: Array<{ role: string; title: string }>;
  shortcuts?: string[];
  tools?: Array<{ name: string; description: string }>;
  error?: string;
}

export async function appBridgeTools(): Promise<AppBridgeState> {
  const native = await invokeSafety<AppBridgeState>("app_bridge_tools", {});
  return native ?? { ok: false, error: "The App-to-MCP bridge needs the macOS desktop app.", tools: [] };
}

export async function runShortcut(name: string): Promise<string> {
  return (await invokeSafety<string>("app_bridge_run_shortcut", { name })) ?? "Shortcuts need the macOS desktop app.";
}

export async function runAppleScript(source: string): Promise<string> {
  return (await invokeSafety<string>("app_bridge_run_applescript", { source })) ?? "AppleScript needs the macOS desktop app.";
}

/* ---------------------------------------------------- Wake-on-change --- */

export async function startWakeRegion(
  region: [number, number, number, number],
  intervalMs = 800,
  diffThreshold = 0.01,
): Promise<string> {
  const result = await invokeSafety<{ ok: boolean; intervalMs?: number; threshold?: number }>("wake_region_start", {
    region,
    intervalMs,
    diffThreshold,
  });
  if (!result?.ok) return "Wake-on-change needs the macOS desktop app.";
  return `Watching [${region.map((value) => Math.round(value)).join(", ")}] every ${result.intervalMs ?? intervalMs} ms (trigger at ${Math.round((result.threshold ?? diffThreshold) * 100)}% pixel change).`;
}

export async function stopWakeRegion(): Promise<void> {
  await invokeSafety("wake_region_stop", {});
}

/** Listens for `lantas:wake-change` events. Returns the unlisten function. */
export interface WakeChange {
  region: number[];
  at?: number;
  changed?: number;
  screenshot?: string;
}

export async function onWakeChange(callback: (change: WakeChange) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<WakeChange>("lantas:wake-change", (event) => {
      callback(event.payload ?? { region: [] });
    });
  } catch {
    return () => {};
  }
}

/* -------------------------------------------------- Ghost action overlay --- */

export interface GhostBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

/**
 * Draws a transparent wireframe box over a target. The user can drag it to
 * correct the AI's aim, or drag its corner to resize. Resolves the adjusted box
 * on Confirm and null on Cancel.
 */
export function showGhostOverlay(box: GhostBox): Promise<GhostBox | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const layer = document.createElement("div");
    layer.setAttribute("data-lantas-ghost", "1");
    layer.style.cssText =
      "position:fixed;inset:0;z-index:99999;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;";
    const rect = document.createElement("div");
    let next = { ...box };
    rect.style.cssText =
      "position:absolute;pointer-events:auto;border:1.5px dashed #4fd1c5;background:rgba(79,209,197,0.10);border-radius:8px;box-shadow:0 0 0 1px rgba(0,0,0,0.25);cursor:move;";
    const tag = document.createElement("span");
    tag.textContent = box.label || "Dry run target";
    tag.style.cssText =
      "position:absolute;left:0;top:-22px;padding:2px 6px;border-radius:5px;background:#0d1117;color:#e6fffb;font-size:11px;white-space:nowrap;";
    const bar = document.createElement("div");
    bar.style.cssText =
      "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);display:flex;gap:8px;align-items:center;padding:8px 12px;border-radius:12px;background:#111827;color:#f9fafb;box-shadow:0 10px 30px rgba(0,0,0,0.35);pointer-events:auto;font-size:12px;";
    const note = document.createElement("span");
    note.textContent = "Drag the box to fix the aim";
    const confirm = document.createElement("button");
    confirm.textContent = "Run action";
    confirm.style.cssText = "padding:5px 10px;border:0;border-radius:7px;background:#4fd1c5;color:#08221f;font-weight:600;cursor:pointer;";
    const cancel = document.createElement("button");
    cancel.textContent = "Cancel";
    cancel.style.cssText = "padding:5px 10px;border:0;border-radius:7px;background:#374151;color:#f3f4f6;font-weight:600;cursor:pointer;";
    bar.append(note, cancel, confirm);
    layer.append(rect, bar);
    rect.append(tag);
    document.body.append(layer);

    const paint = () => {
      rect.style.left = `${next.x}px`;
      rect.style.top = `${next.y}px`;
      rect.style.width = `${next.width}px`;
      rect.style.height = `${next.height}px`;
    };
    paint();
    let drag: { mode: "move" | "size"; startX: number; startY: number; origin: GhostBox } | null = null;
    rect.addEventListener("pointerdown", (event) => {
      const bounds = rect.getBoundingClientRect();
      const onCorner = event.clientX > bounds.right - 16 && event.clientY > bounds.bottom - 16;
      drag = {
        mode: onCorner ? "size" : "move",
        startX: event.clientX,
        startY: event.clientY,
        origin: { ...next },
      };
      rect.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    rect.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (drag.mode === "move") {
        next = {
          ...next,
          x: Math.max(0, drag.origin.x + dx),
          y: Math.max(0, drag.origin.y + dy),
        };
      } else {
        next = {
          ...next,
          width: Math.max(16, drag.origin.width + dx),
          height: Math.max(16, drag.origin.height + dy),
        };
      }
      paint();
    });
    rect.addEventListener("pointerup", () => {
      drag = null;
    });
    const finish = (value: GhostBox | null) => {
      layer.remove();
      window.removeEventListener("keydown", onKey);
      resolve(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(null);
      if (event.key === "Enter") finish(next);
    };
    confirm.addEventListener("click", () => finish(next));
    cancel.addEventListener("click", () => finish(null));
    window.addEventListener("keydown", onKey);
  });
}

/* ----------------------------------------------- Dry-run and region pick --- */

const DRY_RUN_KEY = "lantas.safety.dryrun";

export function dryRunEnabled(): boolean {
  try {
    return localStorage.getItem(DRY_RUN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDryRun(enabled: boolean): void {
  try {
    localStorage.setItem(DRY_RUN_KEY, enabled ? "1" : "0");
  } catch {
    /* storage is optional */
  }
}

let ghostPaused = false;

/** True while the user holds manual control of the Ghost Mode browser. */
export function ghostTakeoverActive(): boolean {
  return ghostPaused;
}

export function setGhostTakeover(paused: boolean): void {
  ghostPaused = paused;
}

export interface PickedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PickTarget {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

/**
 * Opens the full-screen interactive picker and resolves the chosen screen
 * rectangle in display points. The user can drag/resize the box. Resolves
 * null when the user cancels or when the picker is unavailable.
 */
export async function pickScreenRegion(
  initial?: PickTarget | null,
  label = "Drag the box over the target, then press Confirm.",
): Promise<PickedRegion | null> {
  if (!inTauri() || typeof document === "undefined") return null;
  try {
    const [{ listen }, { invoke }, { screenInfo }] = await Promise.all([
      import("@tauri-apps/api/event"),
      import("@tauri-apps/api/core"),
      import("./screenControl"),
    ]);
    const info = await screenInfo();
    const width = Math.max(1, info.width);
    const height = Math.max(1, info.height);
    const fractions = initial
      ? [
          (initial.x - info.x) / width,
          (initial.y - info.y) / height,
          initial.width / width,
          initial.height / height,
        ]
      : [];
    return await new Promise<PickedRegion | null>((resolve) => {
      let done = false;
      let unlisten: (() => void) | null = null;
      let timer = 0;
      const finish = (value: PickedRegion | null) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        unlisten?.();
        resolve(value);
      };
      // Never leave the agent waiting forever if the picker window is closed
      // by the window controls or fails to report back.
      timer = window.setTimeout(() => {
        if (done) return;
        void import("@tauri-apps/api/core").then(({ invoke }) => invoke("region_picker_close")).catch(() => {});
        finish(null);
      }, 180_000);
      void listen<{ region?: number[]; cancel?: boolean }>("lantas:region-picked", (event) => {
        const payload = event.payload;
        if (payload?.cancel || !Array.isArray(payload?.region) || payload.region.length !== 4) {
          finish(null);
          return;
        }
        const [fx, fy, fw, fh] = payload.region;
        finish({
          x: info.x + fx * width,
          y: info.y + fy * height,
          width: fw * width,
          height: fh * height,
        });
      }).then(async (off) => {
        unlisten = off;
        try {
          await invoke("region_picker_show", {
            initial: fractions.length === 4 ? fractions : null,
            label,
          });
        } catch {
          finish(null);
        }
      });
    });
  } catch {
    return null;
  }
}

export interface PickedLasso {
  /** Loop path as [x, y] fractions of the display (0..1, top-left origin). */
  points: Array<[number, number]>;
  /** Bounding box of the loop in global screen pixels. */
  region: PickedRegion;
  /** Bounding box as [x, y, width, height] fractions of the display. */
  fractions: [number, number, number, number];
}

/**
 * Opens the full-screen loop picker: the user draws around a target with the
 * mouse instead of hovering or naming coordinates. Mirrors OpenClicky's
 * lasso gesture; the loop is returned both as a path and as a bounding box.
 */
export async function pickScreenLasso(label = ""): Promise<PickedLasso | null> {
  if (!inTauri() || typeof document === "undefined") return null;
  try {
    const [{ listen }, { invoke }, { screenInfo }] = await Promise.all([
      import("@tauri-apps/api/event"),
      import("@tauri-apps/api/core"),
      import("./screenControl"),
    ]);
    const info = await screenInfo();
    const width = Math.max(1, info.width);
    const height = Math.max(1, info.height);
    return await new Promise<PickedLasso | null>((resolve) => {
      let done = false;
      let unlisten: (() => void) | null = null;
      let timer = 0;
      const finish = (value: PickedLasso | null) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        unlisten?.();
        resolve(value);
      };
      timer = window.setTimeout(() => {
        if (done) return;
        void import("@tauri-apps/api/core")
          .then(({ invoke: close }) => close("region_picker_close"))
          .catch(() => {});
        finish(null);
      }, 180_000);
      void listen<{
        cancel?: boolean;
        lasso?: { points?: number[][]; region?: number[] };
      }>("lantas:region-picked", (event) => {
        const payload = event.payload;
        const box = payload?.lasso?.region;
        const rawPoints = payload?.lasso?.points;
        if (
          payload?.cancel ||
          !Array.isArray(box) ||
          box.length !== 4 ||
          !Array.isArray(rawPoints) ||
          rawPoints.length < 2
        ) {
          finish(null);
          return;
        }
        const [fx, fy, fw, fh] = box;
        finish({
          points: rawPoints.map((pair) => [Number(pair[0]) || 0, Number(pair[1]) || 0]),
          region: {
            x: info.x + fx * width,
            y: info.y + fy * height,
            width: fw * width,
            height: fh * height,
          },
          fractions: [fx, fy, fw, fh],
        });
      }).then(async (off) => {
        unlisten = off;
        try {
          await invoke("region_picker_show", {
            initial: null,
            label,
            mode: "lasso",
          });
        } catch {
          finish(null);
        }
      });
    });
  } catch {
    return null;
  }
}

export interface MovePreview {
  kind: string;
  from: string;
  to: string;
  removed?: string[];
  added?: string[];
}

/** Shows the exact file move/rename diff before the assistant runs it. */
export function confirmFileMove(preview: MovePreview): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(true);
  return new Promise((resolve) => {
    const layer = document.createElement("div");
    layer.setAttribute("data-lantas-ghost", "1");
    layer.style.cssText =
      "position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(4,8,12,0.55);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(560px,92vw);max-height:78vh;overflow:auto;padding:18px;border-radius:14px;background:#0f1720;color:#e6fffb;box-shadow:0 24px 70px rgba(0,0,0,0.5);border:1px solid rgba(125,245,207,0.18);";
    const title = document.createElement("strong");
    title.textContent = `Dry run: ${preview.kind} file`;
    title.style.cssText = "display:block;font-size:14px;margin-bottom:10px;";
    const paths = document.createElement("div");
    paths.style.cssText = "font-family:ui-monospace,Menlo,monospace;font-size:12px;line-height:1.6;margin-bottom:10px;";
    const minus = document.createElement("div");
    minus.textContent = `- ${preview.from}`;
    minus.style.cssText = "color:#ff8a8a;word-break:break-all;";
    const plus = document.createElement("div");
    plus.textContent = `+ ${preview.to}`;
    plus.style.cssText = "color:#7ee787;word-break:break-all;";
    paths.append(minus, plus);
    const diff = document.createElement("pre");
    diff.style.cssText =
      "margin:0 0 14px;padding:10px;border-radius:8px;background:#0a1017;font-family:ui-monospace,Menlo,monospace;font-size:11px;line-height:1.5;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto;";
    const removed = preview.removed ?? [];
    const added = preview.added ?? [];
    diff.textContent =
      removed.length || added.length
        ? [...removed.slice(0, 60).map((line) => `- ${line}`), ...added.slice(0, 60).map((line) => `+ ${line}`)].join("\n")
        : "No text content changes. Only the path moves.";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;";
    const cancel = document.createElement("button");
    cancel.textContent = "Cancel";
    cancel.style.cssText = "padding:7px 12px;border:0;border-radius:8px;background:#334155;color:#f8fafc;font-weight:600;cursor:pointer;";
    const apply = document.createElement("button");
    apply.textContent = "Apply move";
    apply.style.cssText = "padding:7px 12px;border:0;border-radius:8px;background:#7df5cf;color:#05201b;font-weight:700;cursor:pointer;";
    row.append(cancel, apply);
    card.append(title, paths, diff, row);
    layer.append(card);
    document.body.append(layer);
    const finish = (ok: boolean) => {
      layer.remove();
      window.removeEventListener("keydown", onKey);
      resolve(ok);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
      if (event.key === "Enter") finish(true);
    };
    window.addEventListener("keydown", onKey);
    cancel.addEventListener("click", () => finish(false));
    apply.addEventListener("click", () => finish(true));
    apply.focus();
  });
}

/** Presses a control in the front Mac app through the App-to-MCP bridge. */
export async function pressAppControl(title: string): Promise<string> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string>("app_bridge_press", { title });
  } catch (error) {
    return error instanceof Error ? error.message : "Could not press that control.";
  }
}

/* ---------------------------------------------------- Workflow recorder --- */

export interface RecordedStep {
  kind: "click" | "right-click" | "drag" | "type" | "key" | "secret" | "action";
  target: string;
  value?: string;
  at: number;
}

function describeTarget(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "window";
  const aria = target.getAttribute("aria-label");
  const label = aria || (target as HTMLElement).innerText?.trim().slice(0, 40) || target.getAttribute("placeholder") || target.tagName.toLowerCase();
  const id = target.id ? `#${target.id}` : "";
  return `${target.tagName.toLowerCase()}${id}${label ? ` “${label}”` : ""}`.trim();
}

/** Watches real clicks, typing and key presses to build a reusable skill. */
export function startWorkflowRecorder(onStep: (step: RecordedStep) => void): () => void {
  if (typeof document === "undefined") return () => {};
  const skip = (event: Event) => {
    const target = event.target;
    return target instanceof Element && (target.closest("[data-lantas-rec]") !== null || target.getAttribute("data-lantas-ghost") === "1");
  };
  const click = (event: MouseEvent) => {
    if (skip(event)) return;
    onStep({ kind: "click", target: describeTarget(event.target), at: Date.now() });
  };
  const key = (event: KeyboardEvent) => {
    if (skip(event)) return;
    if (event.key === "Enter" || event.key === "Tab" || event.key === "Escape") {
      onStep({ kind: "key", target: describeTarget(event.target), value: event.key, at: Date.now() });
    }
  };
  const change = (event: Event) => {
    if (skip(event)) return;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      if (target.type === "password") return;
      onStep({ kind: "type", target: describeTarget(target), value: target.value.slice(0, 120), at: Date.now() });
    }
  };
  document.addEventListener("click", click, true);
  document.addEventListener("keydown", key, true);
  document.addEventListener("change", change, true);
  return () => {
    document.removeEventListener("click", click, true);
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("change", change, true);
  };
}

/** Starts the native macOS recorder that watches real clicks, drags and keys. */
export async function startSystemRecorder(): Promise<{ ok: boolean; error?: string }> {
  const result = await invokeSafety<{ ok: boolean }>("workflow_record_start", {});
  if (result?.ok) return { ok: true };
  return { ok: false, error: "The system recorder needs macOS Accessibility permission. Using the in-page recorder instead." };
}

/** Stops the native recorder and returns every recorded step. */
export async function stopSystemRecorder(): Promise<RecordedStep[]> {
  const result = await invokeSafety<{ ok: boolean; steps?: RecordedStep[] }>("workflow_record_stop", {});
  const list = Array.isArray(result?.steps) ? [...result!.steps!] : [];
  // The click on the Stop recording button is captured by the native tap just
  // before this call; drop that trailing click.
  const last = list[list.length - 1];
  if (last && last.kind === "click" && Date.now() - last.at < 1500 && /^screen point/i.test(last.target)) {
    list.pop();
  }
  return list;
}

/** Adds a file, app or browser step the assistant ran to a recording. */
export async function noteWorkflowStep(kind: string, target: string, value = ""): Promise<void> {
  await invokeSafety("workflow_record_note", { kind, target, value });
}

export function workflowToSkill(name: string, steps: RecordedStep[]): { name: string; instructions: string; steps: RecordedStep[] } {
  const clean = name.trim() || "Recorded workflow";
  const body = steps
    .map((step, index) => {
      if (step.kind === "click") return `${index + 1}. Click ${step.target}`;
      if (step.kind === "right-click") return `${index + 1}. Right-click ${step.target}`;
      if (step.kind === "drag") return `${index + 1}. Drag from ${step.target}${step.value ? ` to ${step.value}` : ""}`;
      if (step.kind === "key") return `${index + 1}. Press ${step.value} in ${step.target}`;
      if (step.kind === "secret") return `${index + 1}. Type the password or secret in ${step.target} (ask the user if needed; never guess)`;
      if (step.kind === "action") return `${index + 1}. ${step.target}${step.value ? `: ${step.value}` : ""}`;
      return `${index + 1}. Type “${step.value ?? ""}” in ${step.target}`;
    })
    .join("\n");
  return {
    name: clean,
    instructions: `Follow these recorded steps in order. Use the screen and app_bridge tools to act, and stop when the last step is done.\n\n${body}`,
    steps,
  };
}

/* ------------------------------------------------- Hybrid model routing --- */

export interface HybridState {
  enabled: boolean;
  localModel: string;
  routed: number;
  cloudRouted: number;
  savedUsd: number;
  savedRamMb: number;
  savedTokens: number;
}

const HYBRID_KEY = "lantas.safety.hybrid.v1";

export function loadHybrid(): HybridState {
  const base: HybridState = {
    enabled: false,
    localModel: "llama3.2:3b",
    routed: 0,
    cloudRouted: 0,
    savedUsd: 0,
    savedRamMb: 0,
    savedTokens: 0,
  };
  if (typeof window === "undefined") return base;
  try {
    const parsed = JSON.parse(localStorage.getItem(HYBRID_KEY) ?? "null") as Partial<HybridState> | null;
    return parsed && typeof parsed === "object" ? { ...base, ...parsed } : base;
  } catch {
    return base;
  }
}

export function saveHybrid(state: HybridState): void {
  try {
    localStorage.setItem(HYBRID_KEY, JSON.stringify(state));
  } catch {
    /* storage is optional */
  }
}

/** Simple clicks, screen reading and short lookups are cheap enough for a local model. */
export function isSimpleTask(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (!clean) return false;
  if (clean.length > 180) return false;
  const heavy = /\b(code|coding|refactor|debug|implement|architecture|essay|report|thesis|legal|analy[sz]e|research|prove|derive|translate|long|detailed|plan|design)\b/.test(clean);
  if (heavy) return false;
  return /\b(click|tap|open|scroll|read|screenshot|look|find on screen|type|select|press|toggle|what is on|show me|go to)\b/.test(clean) || clean.length < 60;
}

/** Rough USD cost for a token count on a cloud model. Local models cost $0. */
export function estimateCloudCostUsd(provider: string, model: string, inputTokens: number, outputTokens: number): number {
  if (["ollama", "lmstudio", "lantas", "local"].includes(provider.toLowerCase())) return 0;
  const name = model.toLowerCase();
  const cheap = /mini|haiku|flash|nano|small|instant|8b|7b/.test(name);
  const inputRate = cheap ? 0.25 : 3;
  const outputRate = cheap ? 1.25 : 15;
  return (inputTokens / 1_000_000) * inputRate + (outputTokens / 1_000_000) * outputRate;
}

/** Rough RAM a quantised local model needs, in MB. */
export function estimateModelRamMb(model: string): number {
  const match = /(\d+(?:\.\d+)?)\s*b/i.exec(model || "");
  const params = match ? Number(match[1]) : 3;
  return Math.round(420 + params * 620);
}

export function chooseHybridRoute(
  settings: { providers: Record<string, { enabled?: boolean; models?: string[]; apiKey?: string; baseUrl?: string }>; defaultProvider: string; defaultModel: string },
  text: string,
  fallback: { provider: import("./types").ProviderId; model: string },
): { provider: import("./types").ProviderId; model: string; local: boolean } {
  const state = loadHybrid();
  if (!state.enabled) return { ...fallback, local: false };
  const ollama = settings.providers.ollama;
  const localReady = Boolean(ollama?.enabled) && fallback.provider !== "ollama";
  if (localReady && isSimpleTask(text)) {
    const model = state.localModel || ollama?.models?.[0] || "llama3.2:3b";
    return { provider: "ollama", model, local: true };
  }
  return { ...fallback, local: false };
}

/**
 * Updates the live Money & RAM Saved counter after a turn finishes. Cloud
 * routes use real token counts from the provider. Local routes credit the
 * cloud cost they avoided and the RAM a 7B-class local model would have used
 * beyond the small model that answered.
 */
export function recordHybridResult(result: {
  local: boolean;
  fallback: { provider: string; model: string };
  localModel: string;
  inputTokens?: number;
  outputTokens?: number;
  inputChars?: number;
  answerChars?: number;
}): HybridState {
  const state = loadHybrid();
  if (result.local) {
    const inputTokens = result.inputTokens ?? Math.max(1, Math.round((result.inputChars ?? 400) / 4));
    const outputTokens = result.outputTokens ?? Math.max(1, Math.round((result.answerChars ?? 80) / 4));
    const usd = estimateCloudCostUsd(result.fallback.provider, result.fallback.model, inputTokens, outputTokens);
    const localRam = estimateModelRamMb(result.localModel);
    const heavyRam = Math.max(8192, estimateModelRamMb("7b"));
    state.routed += 1;
    state.savedUsd = Number((state.savedUsd + usd).toFixed(6));
    // RAM saved is the live per-turn saving, so keep the peak rather than
    // adding it up without bound.
    state.savedRamMb = Math.max(state.savedRamMb, Math.max(0, heavyRam - localRam));
    state.savedTokens += inputTokens + outputTokens;
  } else if (state.enabled) {
    state.cloudRouted += 1;
  }
  saveHybrid(state);
  return state;
}

/* ---------------------------------------------------- Context Capsules --- */

export interface ContextCapsule {
  kind: "lantas-context-capsule";
  version: 1;
  name: string;
  prompt: string;
  skills: string[];
  permissions: {
    files: boolean;
    commands: boolean;
    screen: boolean;
    control: boolean;
  };
  urls: string[];
  createdAt: number;
}

export function buildCapsule(input: {
  name: string;
  prompt: string;
  skills?: string[];
  permissions?: Partial<ContextCapsule["permissions"]>;
  urls?: string[];
}): ContextCapsule {
  return {
    kind: "lantas-context-capsule",
    version: 1,
    name: input.name.trim() || "Untitled recipe",
    prompt: input.prompt.trim(),
    skills: input.skills ?? [],
    permissions: {
      files: input.permissions?.files ?? false,
      commands: input.permissions?.commands ?? false,
      screen: input.permissions?.screen ?? false,
      control: input.permissions?.control ?? false,
    },
    urls: (input.urls ?? []).map((url) => url.trim()).filter(Boolean),
    createdAt: Date.now(),
  };
}

export function capsuleToFile(capsule: ContextCapsule): string {
  return JSON.stringify(capsule, null, 2);
}

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(payload: string): string {
  const normal = payload.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const padded = normal + "=".repeat((4 - (normal.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

/** Builds a `lantas://capsule?data=…` deep link for a capsule. */
export function deepLinkForCapsule(capsule: ContextCapsule): string {
  return `lantas://capsule?data=${base64UrlEncode(JSON.stringify(capsule))}`;
}

/** Builds a web fallback link that opens the capsule preview in Lantas. */
export function webLinkForCapsule(capsule: ContextCapsule): string {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}${window.location.pathname}#capsule=${base64UrlEncode(JSON.stringify(capsule))}`;
}

export function parseCapsule(raw: string): ContextCapsule | null {
  try {
    const value = JSON.parse(raw) as Partial<ContextCapsule>;
    if (!value || value.kind !== "lantas-context-capsule" || typeof value.prompt !== "string") return null;
    return buildCapsule({
      name: typeof value.name === "string" ? value.name : "Imported recipe",
      prompt: value.prompt,
      skills: Array.isArray(value.skills) ? value.skills.map(String) : [],
      permissions: value.permissions,
      urls: Array.isArray(value.urls) ? value.urls.map(String) : [],
    });
  } catch {
    return null;
  }
}

/** Reads a `lantas://capsule?...` link or a `#capsule=` hash made by Lantas. */
export function capsuleFromDeepLink(link: string): ContextCapsule | null {
  try {
    const query = link.split("?")[1] ?? "";
    const payload = new URLSearchParams(query).get("data");
    if (!payload) return null;
    return parseCapsule(decodeURIComponent(base64UrlDecode(payload)));
  } catch {
    return null;
  }
}

export function capsuleFromLocation(): ContextCapsule | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (hash.startsWith("#capsule=")) {
    try {
      return parseCapsule(decodeURIComponent(base64UrlDecode(hash.slice("#capsule=".length))));
    } catch {
      return null;
    }
  }
  const href = window.location.href;
  if (href.startsWith("lantas://capsule")) {
    return capsuleFromDeepLink(href);
  }
  return null;
}

/** Downloads a `.lantas` capsule file. */
export function downloadCapsule(capsule: ContextCapsule): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([capsuleToFile(capsule)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${capsule.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "recipe"}.lantas`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
