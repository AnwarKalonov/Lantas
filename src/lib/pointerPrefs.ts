/**
 * Pointer and wake-animation preferences readable from non-React helpers.
 *
 * The store owns the settings; App mirrors the two relevant fields here on
 * every change so screenControl can decide whether to move the real cursor or
 * draw the gradient AI pointer without importing React state.
 */

export interface PointerPrefs {
  controlPointer: "ai" | "system";
  activationFx: boolean;
}

let prefs: PointerPrefs = { controlPointer: "ai", activationFx: true };

export function setPointerPrefs(next: Partial<PointerPrefs>): void {
  prefs = {
    controlPointer: next.controlPointer === "system" ? "system" : next.controlPointer === "ai" ? "ai" : prefs.controlPointer,
    activationFx:
      typeof next.activationFx === "boolean" ? next.activationFx : prefs.activationFx,
  };
}

export function getPointerPrefs(): PointerPrefs {
  return prefs;
}
