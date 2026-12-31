/**
 * Screen annotations for Lantas Live.
 *
 * The marks are drawn by the pointer overlay window (ScreenOverlay.tsx),
 * which listens for `lantas:screen-annotation`. Their shapes, colours, callout
 * placement and fade follow OpenSkydive's AnnotationLayer.swift and Opensky's
 * overlay (MIT, Copyright (c) 2026 Nafis Faysal; MIT, Copyright (c) 2026 Saad
 * Kamal and Opensky contributors). See THIRD_PARTY_NOTICES.md.
 */

import type { AnnotationMark } from "./annotations";

let hideTimer: number | undefined;
let hideAt = 0;
let markSeq = 0;

/**
 * Keeps the overlay up long enough for the longest effect. Several effects run
 * together (heartbeat + loop), so the latest deadline always wins whichever
 * call resolves last.
 */
function scheduleHide(ms: number) {
  const target = Math.max(hideAt, Date.now() + ms);
  hideAt = target;
  if (hideTimer) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    hideTimer = undefined;
    if (Date.now() < hideAt - 40) {
      scheduleHide(hideAt - Date.now());
      return;
    }
    hideAt = 0;
    void import("../native").then(({ overlayHide }) => overlayHide()).catch(() => {});
  }, Math.max(40, target - Date.now()));
}

/** Emits an overlay event again shortly after the first send, because a newly
 * created overlay webview drops events that arrive before its listener mounts. */
async function emitWithRetry(
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo("screen-overlay", event, payload);
  for (const delay of [450, 1_100]) {
    window.setTimeout(() => {
      void emitTo("screen-overlay", event, payload).catch(() => {});
    }, delay);
  }
}

function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Gives a mark an id when the caller has none. */
export function nextMarkId(): string {
  markSeq += 1;
  return `live-mark-${Date.now().toString(36)}-${markSeq}`;
}

/**
 * Shows the pointer overlay and pushes marks to it. The overlay follows the
 * pointer through spaces, so it only needs showing once; it is hidden again a
 * few seconds after the last mark, matching the fade in ScreenOverlay.
 */
export async function annotateOnScreen(marks: AnnotationMark[]): Promise<boolean> {
  if (!inTauri() || !marks.length) return false;
  try {
    const { emitTo } = await import("@tauri-apps/api/event");
    const { overlayShow, overlayHide } = await import("../native");
    await overlayShow();
    await emitTo("screen-overlay", "lantas:screen-annotation", { marks });
    scheduleHide(11_000);
    return true;
  } catch {
    return false;
  }
}

/**
 * Wakes the screen cue: one quiet ring floats around the real macOS pointer
 * (the overlay follows the pointer while the cue is alive). The system cursor
 * stays visible and no second cursor is drawn. It runs on the click-through
 * overlay, so it never takes a click.
 */
export async function playActivationFx(
  options: { kind?: "wake" | "draw"; x?: number; y?: number } = {},
): Promise<boolean> {
  if (!inTauri()) return false;
  try {
    const { overlayShow } = await import("../native");
    let x = options.x;
    let y = options.y;
    if (x === undefined || y === undefined) {
      // Put the ring around the real pointer so it reads as the user's own
      // cursor, not a random mark on the screen.
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const [pointer, info] = await Promise.all([
          invoke<{ x: number; y: number }>("screen_pointer"),
          invoke<{ x: number; y: number; width: number; height: number }>("screen_info"),
        ]);
        if (info.width > 0 && info.height > 0) {
          x = (pointer.x - info.x) / info.width;
          y = (pointer.y - info.y) / info.height;
        }
      } catch {
        /* fall back to the centre of the display */
      }
    }
    await overlayShow();
    await emitWithRetry("lantas:screen-activation", {
      x: x ?? 0.5,
      y: y ?? 0.5,
      kind: options.kind ?? "wake",
      at: Date.now(),
    });
    scheduleHide(1900);
    return true;
  } catch {
    return false;
  }
}

/** Draws the user's own loop on the overlay, animating the stroke like a pen. */
export async function drawLassoOnScreen(
  points: Array<[number, number]>,
): Promise<boolean> {
  if (!inTauri() || !points.length) return false;
  try {
    const { overlayShow } = await import("../native");
    await overlayShow();
    await emitWithRetry("lantas:screen-lasso", { points, at: Date.now() });
    scheduleHide(5600);
    return true;
  } catch {
    return false;
  }
}

/** Removes every annotation from the screen at once. */
export async function clearAnnotations(): Promise<void> {
  if (!inTauri()) return;
  try {
    const { emitTo } = await import("@tauri-apps/api/event");
    await emitTo("screen-overlay", "lantas:screen-annotation", { clear: true });
  } catch {
    /* no overlay window */
  }
}

/** Hides the pointer overlay and forgets the pending hide timer. */
export async function hideAnnotations(): Promise<void> {
  if (hideTimer) {
    window.clearTimeout(hideTimer);
    hideTimer = undefined;
  }
  if (!inTauri()) return;
  try {
    const { overlayHide } = await import("../native");
    await overlayHide();
  } catch {
    /* not in the desktop app */
  }
}
