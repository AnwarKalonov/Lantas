/**
 * Tracks whether the Lantas window is visible and focused.
 *
 * Cosmetic work (the mascot's frame loop, hover sweeps, CSS animations and
 * backdrop blurs) does not need to run while Lantas sits in the background.
 * Pausing it there keeps other apps responsive on the same Mac. When the window
 * comes back, `subscribeAppWake` listeners restart their loops and the
 * `data-window-idle` attribute is removed so CSS animations resume.
 */

let idle = false;
const wakeListeners = new Set<() => void>();

function setWindowIdle(next: boolean): void {
  if (idle === next) return;
  idle = next;
  if (typeof document !== "undefined") {
    if (next) document.documentElement.dataset.windowIdle = "true";
    else delete document.documentElement.dataset.windowIdle;
  }
  if (!next) {
    for (const listener of Array.from(wakeListeners)) {
      try {
        listener();
      } catch {
        // One broken loop must not keep the others asleep.
      }
    }
  }
}

/** True while the window is hidden or in the background. */
export function isAppIdle(): boolean {
  return idle;
}

/** Runs `listener` when the window becomes active again. Returns an unsubscribe. */
export function subscribeAppWake(listener: () => void): () => void {
  wakeListeners.add(listener);
  return () => {
    wakeListeners.delete(listener);
  };
}

/** Call once at boot. Returns a cleanup function. */
export function initWindowActivity(): () => void {
  if (typeof window === "undefined") return () => undefined;

  const onVisibility = () => setWindowIdle(document.hidden);
  const onBlur = () => setWindowIdle(true);
  const onFocus = () => setWindowIdle(false);
  const onPageHide = () => setWindowIdle(true);
  const onPageShow = () => setWindowIdle(document.hidden);
  // In case a blur event was missed, the first real interaction wakes the UI.
  const onPointerDown = () => {
    if (idle && document.hasFocus()) setWindowIdle(false);
  };
  const onKeyDown = () => {
    if (idle && document.hasFocus()) setWindowIdle(false);
  };

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("keydown", onKeyDown);
  setWindowIdle(document.hidden);

  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("keydown", onKeyDown);
  };
}
