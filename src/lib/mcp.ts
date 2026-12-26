import { httpFetch } from "./providers";
import type { ChatImage } from "./providers";
import { inTauri } from "./native";
import type { McpServer, McpTransport, WorkspaceFile } from "./types";
import { APP_VERSION } from "./updates";

/**
 * A small MCP client for remote servers.
 *
 * Lantas stores MCP servers for the user. This is the part that actually talks
 * to them: one Streamable HTTP JSON-RPC session, initialize, notifications and
 * tools/list or tools/call. It runs in the app, so it uses the same HTTP bridge
 * as the model providers and the desktop build avoids CORS in the same way.
 *
 * Stdio servers run as a local process. The desktop runtime starts the
 * command through `mcp_stdio_call` (src-tauri/src/mcp_stdio.rs), completes the
 * initialize handshake and runs one tools/list or tools/call. In the browser
 * they report a clear error instead of pretending to work.
 */

export interface McpTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpResult {
  ok: boolean;
  text: string;
  images?: ChatImage[];
  error?: string;
}

export interface McpConfigDraft {
  name: string;
  transport: McpTransport;
  url?: string;
  command?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Parse the shared `mcp.json` format (`{"mcpServers": {...}}`) into Lantas
 * servers. Supports remote (url + headers) and local (command + args + env)
 * entries, like the config files Claude Code, Cursor and Freebuff use.
 * `$NAME` and `${NAME}` in env/headers/url resolve from `env` when present.
 */
export function parseMcpConfig(
  text: string,
  env: Record<string, string | undefined> = {},
): { servers: McpConfigDraft[]; warnings: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("mcp.json is not valid JSON.");
  }
  const root = (parsed ?? {}) as Record<string, unknown>;
  const table =
    root.mcpServers && typeof root.mcpServers === "object"
      ? (root.mcpServers as Record<string, unknown>)
      : root;
  const resolve = (value: string): string => {
    return value
      .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, key: string) => env[key] ?? whole)
      .replace(/\$([A-Za-z_][A-Za-z0-9_]*)\b/g, (whole, key: string) => env[key] ?? whole);
  };
  const mapStrings = (input: unknown): Record<string, string> | undefined => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (typeof value === "string") out[key] = resolve(value);
    }
    return Object.keys(out).length ? out : undefined;
  };
  const servers: McpConfigDraft[] = [];
  const warnings: string[] = [];
  for (const [name, raw] of Object.entries(table)) {
    if (!name || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const headers = mapStrings(entry.headers);
    if (typeof entry.url === "string" && entry.url.trim()) {
      const url = resolve(entry.url.trim());
      servers.push({ name, transport: "http", url, headers });
      continue;
    }
    if (typeof entry.command === "string" && entry.command.trim()) {
      const args = Array.isArray(entry.args)
        ? entry.args.map((value) => String(value))
        : typeof entry.args === "string"
          ? [entry.args]
          : [];
      const command = [entry.command.trim(), ...args].map(shellQuote).join(" ");
      servers.push({
        name,
        transport: "stdio",
        command,
        env: mapStrings(entry.env),
      });
      continue;
    }
    warnings.push(`${name}: needs a url or a command`);
  }
  return { servers, warnings };
}

/** Project-scoped MCP servers and warnings from `.agents/mcp.json`. */
export function projectMcpDetails(files: WorkspaceFile[]): {
  servers: McpServer[];
  warnings: string[];
} {
  const config = files
    .filter((file) => !file.dir && /(^|\/)\.agents\/mcp\.json$/.test(file.path.replace(/\\/g, "/")))
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
  if (!config) return { servers: [], warnings: [] };
  try {
    const { servers, warnings } = parseMcpConfig(config.text);
    const notes = [...warnings];
    const mapped = servers.map((server) => {
      const values = [
        server.url ?? "",
        server.command ?? "",
        ...Object.values(server.headers ?? {}),
        ...Object.values(server.env ?? {}),
      ];
      if (values.some((value) => /\$(?:\{?[A-Za-z_][A-Za-z0-9_]*\}?)/.test(value))) {
        notes.push(
          `${server.name}: uses an environment variable the app cannot read. Put the literal value in its header or env in Settings → Integrations, or use Lantas CLI where shell variables resolve.`,
        );
      }
      return {
        id: `project:${server.name}`,
        name: server.name,
        transport: server.transport,
        url: server.url,
        command: server.command,
        headers: server.headers,
        env: server.env,
        enabled: true,
        status: "untested" as const,
        detail: "From .agents/mcp.json",
      };
    });
    return { servers: mapped, warnings: notes };
  } catch (error) {
    return {
      servers: [],
      warnings: [
        `.agents/mcp.json could not be read: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}

export function projectMcpServers(files: WorkspaceFile[]): McpServer[] {
  return projectMcpDetails(files).servers;
}

/** Enabled servers, with project `.agents/mcp.json` entries merged in. */
export function effectiveMcpServers(
  configured: McpServer[],
  files: WorkspaceFile[] = [],
): McpServer[] {
  const enabled = configured.filter((server) => server.enabled);
  // A server the user turned off, or already added, stays off: the project
  // file must not silently re-enable it.
  const project = projectMcpServers(files).filter(
    (entry) =>
      !configured.some(
        (server) =>
          server.name === entry.name ||
          (entry.url && server.url === entry.url) ||
          (entry.command && server.command === entry.command),
      ),
  );
  return [...enabled, ...project];
}

interface RpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

const PROTOCOL = "2025-06-18";

function sessionHeaders(server: McpServer, sessionId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(server.headers ?? {}),
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return headers;
}

/** One JSON-RPC message over Streamable HTTP, with an SSE body unwrapped. */
async function rpc(
  server: McpServer,
  body: Record<string, unknown>,
  sessionId?: string,
): Promise<{ message: RpcResponse; sessionId?: string }> {
  if (server.transport === "stdio") {
    throw new Error(
      "This server starts a local process, which only the desktop app can do. Open Lantas on the Mac instead of a browser tab.",
    );
  }
  if (!server.url) throw new Error("This server has no URL.");

  const response = await httpFetch(server.url, {
    method: "POST",
    headers: sessionHeaders(server, sessionId),
    body: JSON.stringify(body),
  });

  const sid = response.headers?.get?.("mcp-session-id") ?? sessionId;
  const raw = await response.text();

  if (!response.ok) {
    const detail = raw.trim().slice(0, 300);
    throw new Error(
      `${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`,
    );
  }

  // A streamable server may answer with an SSE stream. Take the first message
  // whose id matches the request, or the first data frame for a notification.
  const wantedId = body.id as number | undefined;
  const frames = raw
    .split(/\n\n/)
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n"),
    )
    .filter(Boolean);

  const candidates = frames.length ? frames : [raw];
  for (const frame of candidates) {
    try {
      const parsed = JSON.parse(frame) as RpcResponse;
      if (wantedId === undefined || parsed.id === wantedId || parsed.id === null) {
        return { message: parsed, sessionId: sid };
      }
    } catch {
      /* a heartbeat or a non-JSON frame: keep reading */
    }
  }
  throw new Error("The server answered, but not with an MCP response.");
}

/** initialize + notifications/initialized, returning the server's session id. */
async function openSession(server: McpServer): Promise<string | undefined> {
  const { message, sessionId } = await rpc(server, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "Lantas", version: APP_VERSION },
    },
  });
  if (message.error) throw new Error(message.error.message ?? "initialize failed");
  try {
    await rpc(
      server,
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      sessionId,
    );
  } catch {
    /* some servers do not answer the notification; the session is still open */
  }
  return sessionId;
}

const STDIO_UNAVAILABLE =
  "This server runs as a local process, which only the desktop app can start. Open Lantas on the Mac instead of a browser tab.";

/** Runs one stdio MCP request through the Rust bridge and returns its result. */
async function stdioRequest(
  server: McpServer,
  action: "list" | "call",
  tool?: string,
  args?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!inTauri()) throw new Error(STDIO_UNAVAILABLE);
  if (!server.command) throw new Error("This local server has no command to run.");
  const { invoke } = await import("@tauri-apps/api/core");
  const result = await invoke<Record<string, unknown>>("mcp_stdio_call", {
    command: server.command,
    env: server.env ?? null,
    action,
    tool: action === "call" ? (tool ?? "") : null,
    arguments: action === "call" ? (args ?? {}) : null,
  });
  return result && typeof result === "object" ? result : {};
}

export async function listMcpTools(server: McpServer): Promise<McpTool[]> {
  let result: { tools?: Array<Record<string, unknown>> } | undefined;
  if (server.transport === "stdio") {
    result = (await stdioRequest(server, "list")) as {
      tools?: Array<Record<string, unknown>>;
    };
  } else {
    const sessionId = await openSession(server);
    const { message } = await rpc(
      server,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      sessionId,
    );
    if (message.error) throw new Error(message.error.message ?? "tools/list failed");
    result = message.result as { tools?: Array<Record<string, unknown>> } | undefined;
  }
  return (result?.tools ?? []).map((tool) => ({
    name: String(tool.name ?? ""),
    description: String(tool.description ?? ""),
    inputSchema: (tool.inputSchema as Record<string, unknown>) ?? undefined,
  }));
}

/** Turns an MCP tools/call result into Lantas text and images. */
function parseToolResult(result: unknown): McpResult {
  const payload = (result ?? {}) as {
    content?: Array<Record<string, unknown>>;
    isError?: boolean;
    structuredContent?: unknown;
  };
  const text: string[] = [];
  const images: ChatImage[] = [];
  const MAX_TEXT = 24_000;
  for (const part of payload.content ?? []) {
    if (part.type === "text" && typeof part.text === "string") {
      text.push(part.text.slice(0, MAX_TEXT));
    } else if (part.type === "image" && typeof part.data === "string") {
      images.push({ mime: String(part.mimeType ?? "image/png"), data: part.data });
    } else if (part.type === "audio" && typeof part.data === "string") {
      text.push(`[audio ${String(part.mimeType ?? "audio")}, ~${Math.round((part.data.length * 3) / 4)} bytes]`);
    } else if (part.type === "resource" && part.resource) {
      const resource = part.resource as {
        text?: string;
        blob?: string;
        uri?: string;
        mimeType?: string;
      };
      const mime = String(resource.mimeType ?? "");
      if (typeof resource.text === "string") {
        text.push(resource.text.slice(0, MAX_TEXT));
      } else if (typeof resource.blob === "string" && mime.startsWith("image/")) {
        images.push({ mime, data: resource.blob });
      } else if (typeof resource.blob === "string") {
        const bytes = Math.round((resource.blob.length * 3) / 4);
        text.push(
          `[resource ${resource.uri ?? "unknown"}: ${mime || "application/octet-stream"}, ~${bytes} bytes, not displayable]`,
        );
      } else {
        text.push(JSON.stringify(part.resource));
      }
    } else {
      text.push(JSON.stringify(part));
    }
  }
  if (payload.structuredContent !== undefined) {
    const structured = JSON.stringify(payload.structuredContent);
    if (structured && !text.includes(structured)) text.push(structured.slice(0, MAX_TEXT));
  }
  return {
    ok: !payload.isError,
    text: text.join("\n").trim() || "(the server returned no text)",
    images: images.length ? images : undefined,
  };
}

/**
 * Runs several tools on ONE local (stdio) server process and returns each
 * result as text and images. Used by the computer tool: the Lantas Live helper
 * carries Benson's InputInjector and AccessibilityEngine, and a batch of
 * OpenSky-style steps runs in a single helper start.
 */
export async function callLocalTools(
  command: string,
  calls: Array<{ tool: string; arguments?: Record<string, unknown> }>,
): Promise<McpResult[]> {
  if (!inTauri()) throw new Error(STDIO_UNAVAILABLE);
  if (!calls.length) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const results = await invoke<Record<string, unknown>[]>("mcp_stdio_tools", {
    command,
    env: null,
    calls: calls.map((call) => ({ tool: call.tool, arguments: call.arguments ?? {} })),
  });
  return (Array.isArray(results) ? results : []).map(parseToolResult);
}

export async function callMcpTool(
  server: McpServer,
  tool: string,
  args: Record<string, unknown>,
): Promise<McpResult> {
  if (server.transport === "stdio") {
    try {
      const result = await stdioRequest(server, "call", tool, args);
      return parseToolResult(result);
    } catch (error) {
      return {
        ok: false,
        text: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const sessionId = await openSession(server);
  const { message } = await rpc(
    server,
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: tool, arguments: args },
    },
    sessionId,
  );
  if (message.error) {
    return { ok: false, text: "", error: message.error.message ?? "tools/call failed" };
  }
  return parseToolResult(message.result);
}
