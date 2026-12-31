import type { McpServer, Settings, Skill } from "./types";

/** What the notch can say about Lantas without mounting the whole app. */
export interface NotchAppState {
  model: string;
  provider: string;
  mcp: McpServer[];
  skills: Skill[];
  commands: number;
  sessions: number;
}

const EMPTY: NotchAppState = {
  model: "Default model",
  provider: "Lantas",
  mcp: [],
  skills: [],
  commands: 0,
  sessions: 0,
};

function title(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : "";
}

/**
 * The main window keeps everything under one key. The notch is a second
 * webview on the same origin, so it reads the same store instead of asking
 * the app to forward a copy that can go stale.
 */
export function readNotchAppState(): NotchAppState {
  try {
    const raw = localStorage.getItem("lantas.app.v2");
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as {
      settings?: Settings;
      mcpServers?: McpServer[];
      skills?: Skill[];
      commands?: unknown[];
      sessions?: unknown[];
    };
    const settings = parsed.settings;
    return {
      model: settings?.defaultModel?.trim() || EMPTY.model,
      provider: title(settings?.defaultProvider ?? "") || EMPTY.provider,
      mcp: Array.isArray(parsed.mcpServers) ? parsed.mcpServers : [],
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      commands: Array.isArray(parsed.commands) ? parsed.commands.length : 0,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions.length : 0,
    };
  } catch {
    return EMPTY;
  }
}

export function mcpState(server: McpServer): string {
  if (!server.enabled) return "Off";
  if (server.status === "connected") return "Connected";
  if (server.status === "error") return "Error";
  return "Not tested";
}
