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
let markSeq = 0;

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
    if (hideTimer) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      void overlayHide().catch(() => {});
    }, 11_000);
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
