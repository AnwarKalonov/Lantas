import { httpFetch } from "./providers";
import type { ChatImage } from "./providers";
import { inTauri } from "./native";
import type { McpServer } from "./types";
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
  for (const part of payload.content ?? []) {
    if (part.type === "text" && typeof part.text === "string") text.push(part.text);
    else if (part.type === "image" && typeof part.data === "string") {
      images.push({ mime: String(part.mimeType ?? "image/png"), data: part.data });
    } else if (part.type === "resource" && part.resource) {
      const resource = part.resource as { text?: string; uri?: string };
      text.push(resource.text ?? `[resource ${resource.uri ?? "unknown"}]`);
    } else {
      text.push(JSON.stringify(part));
    }
  }
  if (!text.length && payload.structuredContent) {
    text.push(JSON.stringify(payload.structuredContent));
  }
  return {
    ok: !payload.isError,
    text: text.join("\n").trim() || "(the server returned no text)",
    images: images.length ? images : undefined,
  };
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
