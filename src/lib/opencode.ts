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

export interface OpenCodeServer {
  base: string;
  /** HTTP Basic password (user "opencode"); empty when the server has none. */
  password: string;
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

let known: { port: number; password: string } | null = null;

/** Starts (or reuses) the local OpenCode server and returns its port and password. */
export async function opencodeServe(): Promise<{ port: number; password: string }> {
  if (!desktop()) {
    throw new Error("OpenCode on this Mac needs the Lantas desktop app.");
  }
  if (known) return { ...known };
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("opencode_serve");
  const parsed = JSON.parse(raw) as {
    ok?: boolean;
    port?: number;
    password?: string;
    error?: string;
  };
  if (!parsed.port) {
    throw new Error(parsed.error || "OpenCode did not report a local port.");
  }
  known = { port: parsed.port, password: typeof parsed.password === "string" ? parsed.password : "" };
  return { ...known };
}

export async function opencodeStop(): Promise<void> {
  known = null;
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
  return (await opencodeServer()).base;
}

/** The base URL and password of the local server, once it is running. */
export async function opencodeServer(): Promise<OpenCodeServer> {
  const { port, password } = await opencodeServe();
  return { base: `http://127.0.0.1:${port}`, password };
}
