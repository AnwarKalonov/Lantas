import type { McpServer, SyncConfig } from "./types";

/**
 * MCP servers for the phone. Remote HTTP servers are called through the paired
 * computer, which does the JSON-RPC handshake (initialize, tools/list,
 * tools/call) and returns plain text for the assistant. Servers that run as a
 * local command on the computer need Lantas desktop.
 */

export async function mcpAction(
  cfg: SyncConfig,
  action: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string }> {
  if (!cfg.url || !cfg.token) {
    return { ok: false, text: "Pair with the computer first. MCP servers run through Lantas on the computer." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`${cfg.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({ action, ...args }),
      signal: controller.signal,
    });
    const text = await response.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      return { ok: false, text: data?.error ? String(data.error) : `The computer answered ${response.status}.` };
    }
    return { ok: Boolean(data?.ok), text: String(data?.text ?? (data?.ok ? "Done." : "The MCP call failed.")) };
  } catch (error) {
    const aborted = (error as { name?: string })?.name === "AbortError";
    return {
      ok: false,
      text: aborted
        ? "The MCP server did not answer in time."
        : `Could not reach the computer for MCP: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function mcpServerList(servers: McpServer[]): string {
  const usable = (servers ?? []).filter((server) => server && server.name);
  if (!usable.length) {
    return "No MCP servers are set up. Add a remote MCP server in Settings → MCP servers, or add one in Lantas desktop and sync.";
  }
  return usable
    .map((server) => {
      const kind = server.transport === "stdio" ? "local command (desktop only)" : server.transport;
      const where = server.url ?? server.command ?? "";
      return `- ${server.name} [${kind}] ${server.enabled === false ? "(disabled)" : ""} ${where}`;
    })
    .join("\n");
}
