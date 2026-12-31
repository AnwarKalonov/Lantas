/**
 * True only in the Lantas Demo build (VITE_LANTAS_DEMO=1 at build time).
 * Kept in its own tiny file so low-level modules can check it without
 * pulling in the demo scripts, the question card or the notch bridge.
 */
export const DEMO = import.meta.env.VITE_LANTAS_DEMO === "1";
