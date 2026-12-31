// Lantas is served from the root in the desktop app and the web build, so paths
// need no prefix. Kept as a pass-through so the ported OpenUI components keep
// the same call sites as the source project.
export const withBase = (path: string) => path;
