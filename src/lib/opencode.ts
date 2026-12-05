/**
 * OpenCode on this Mac.
 *
 * OpenCode stores the provider sign-ins the user already made and exposes the
 * resulting model catalog from its own CLI and local server. Lantas uses that
 * instead of asking for a second API key, which is how the OpenCode app itself
 * (and agents built on it) let people keep their existing models.
 */

export interface OpenCodeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  models: string[];
  detail: string;
}

function desktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const MISSING: OpenCodeStatus = {
  found: false,
  path: null,
  version: null,
  models: [],
  detail: "OpenCode on this Mac needs the Lantas desktop app.",
};

export async function opencodeStatus(): Promise<OpenCodeStatus> {
  if (!desktop()) return MISSING;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string>("opencode_status");
    const parsed = JSON.parse(raw) as OpenCodeStatus;
    return {
      found: Boolean(parsed.found),
      path: parsed.path ?? null,
      version: parsed.version ?? null,
      models: Array.isArray(parsed.models) ? parsed.models : [],
      detail: parsed.detail || "",
    };
  } catch (error) {
    return {
      ...MISSING,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

let knownPort = 0;

/** Starts (or reuses) the local OpenCode server and returns its port. */
export async function opencodeServe(): Promise<number> {
  if (!desktop()) {
    throw new Error("OpenCode on this Mac needs the Lantas desktop app.");
  }
  if (knownPort) return knownPort;
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("opencode_serve");
  const parsed = JSON.parse(raw) as { ok?: boolean; port?: number; error?: string };
  if (!parsed.port) {
    throw new Error(parsed.error || "OpenCode did not report a local port.");
  }
  knownPort = parsed.port;
  return knownPort;
}

export async function opencodeStop(): Promise<void> {
  knownPort = 0;
  if (!desktop()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("opencode_stop");
  } catch {
    /* the app is closing or the server already stopped */
  }
}

/** The base URL of the local server, once it is running. */
export async function opencodeBase(): Promise<string> {
  return `http://127.0.0.1:${await opencodeServe()}`;
}
