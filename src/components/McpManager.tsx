import { useMemo, useState } from "react";
import { AUTH_LABEL, MARKET_GROUPS, MCP_CATALOG, installNote } from "../lib/mcpCatalog";
import { httpFetch } from "../lib/providers";
import { useStore } from "../lib/store";
import type { McpServer, McpTransport } from "../lib/types";
import { cx, timeAgo, uid } from "../lib/util";
import { Icon } from "./Icons";

interface Draft {
  name: string;
  transport: McpTransport;
  url: string;
  command: string;
}

const EMPTY: Draft = { name: "", transport: "http", url: "", command: "" };

const STATUS_LABEL: Record<McpServer["status"], string> = {
  connected: "Connected",
  error: "Needs a fix",
  untested: "Not tested",
};

function serverName(entry: (typeof MCP_CATALOG)[number]) {
  return entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

export function McpManager({ compact = false }: { compact?: boolean }) {
  const { state, addMcp, updateMcp, deleteMcp, notify } = useStore();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");

  const installed = (url?: string, command?: string) =>
    state.mcpServers.some((server) =>
      url ? server.url === url : command ? server.command === command : false,
    );

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filter = MARKET_GROUPS.find((item) => item.id === group);
    return MCP_CATALOG.filter((entry) => {
      if (filter && filter.categories.length && !filter.categories.includes(entry.category)) {
        return false;
      }
      if (!term) return true;
      return `${entry.name} ${entry.publisher} ${entry.description} ${entry.category}`
        .toLowerCase()
        .includes(term);
    });
  }, [query, group]);

  const test = async (server: McpServer) => {
    if (server.transport === "stdio") {
      updateMcp(server.id, {
        status: "error",
        detail: "Local servers start with the desktop app. A browser tab cannot spawn one.",
        checkedAt: Date.now(),
      });
      notify("Local servers start with the desktop app", "error");
      return;
    }
    if (!server.url) {
      updateMcp(server.id, { status: "error", detail: "No URL set", checkedAt: Date.now() });
      return;
    }

    setTesting(server.id);
    try {
      const response = await httpFetch(server.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "lantas", version: "0.1.0" },
          },
        }),
      });

      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      const body = await response.text();
      const accepted = body.includes("result") || body.includes("serverInfo");
      updateMcp(server.id, {
        status: accepted ? "connected" : "error",
        detail: accepted ? "Handshake accepted" : "Answered without an MCP initialize result",
        checkedAt: Date.now(),
      });
      notify(accepted ? `${server.name} connected` : `${server.name} did not complete the handshake`, accepted ? "default" : "error");
    } catch (error) {
      const detail =
        error instanceof TypeError
          ? "Could not reach the server. The desktop app goes through the native client."
          : error instanceof Error
            ? error.message
            : String(error);
      updateMcp(server.id, { status: "error", detail, checkedAt: Date.now() });
      notify(`${server.name}: ${detail}`, "error");
    } finally {
      setTesting(null);
    }
  };

  const install = (entry: (typeof MCP_CATALOG)[number]) => {
    if (installed(entry.url, entry.command)) {
      notify(`${entry.name} is already added`);
      return;
    }
    addMcp({
      id: uid("mcp"),
      name: serverName(entry),
      transport: entry.transport,
      url: entry.url,
      command: entry.command,
      enabled: true,
      status: "untested",
      detail:
        entry.transport === "stdio"
          ? "Starts with the desktop app"
          : entry.auth === "token"
            ? `Needs ${entry.keyName ?? "an API key"}`
            : entry.auth === "oauth"
              ? "Sign in on the first connection"
              : "Not tested yet",
    });
    notify(`${entry.name} added. ${installNote(entry)}`);
  };

  const submit = () => {
    const name = draft.name.trim();
    if (!name) {
      notify("Give the server a name", "error");
      return;
    }
    if (draft.transport === "http" && !draft.url.trim()) {
      notify("An HTTP server needs a URL", "error");
      return;
    }
    if (draft.transport === "stdio" && !draft.command.trim()) {
      notify("A local server needs a command", "error");
      return;
    }
    addMcp({
      id: uid("mcp"),
      name,
      transport: draft.transport,
      url: draft.transport === "http" ? draft.url.trim() : undefined,
      command: draft.transport === "stdio" ? draft.command.trim() : undefined,
      enabled: true,
      status: "untested",
      detail: "Not tested yet",
    });
    setDraft(EMPTY);
    setAdding(false);
    notify(`${name} added`);
  };

  const byId = new Map(state.mcpServers.map((server) => [server.name, server]));

  return (
    <div className={cx("mm", compact && "is-compact")}>
      {!compact && (
        <section className="mcp-market" aria-labelledby="market-title">
          <div className="mcp-market-head">
            <div>
              <h2 id="market-title">MCP market</h2>
              <p className="mcp-market-lede">
                Add a server and the model gets its tools. Remote servers sign in once. Local
                servers run on this Mac.
              </p>
            </div>
            <span className="mcp-market-count">
              {visible.length === MCP_CATALOG.length
                ? `${MCP_CATALOG.length} servers`
                : `${visible.length} of ${MCP_CATALOG.length}`}
            </span>
          </div>

          <div className="mcp-market-tools">
            <label className="mcp-market-search">
              <Icon name="search" size={14} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search the market"
                spellCheck={false}
                aria-label="Search MCP servers"
              />
              {query && (
                <button
                  type="button"
                  className="mcp-market-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </label>
            <div className="mcp-market-chips" role="group" aria-label="Filter by kind">
              {MARKET_GROUPS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={cx("mcp-market-chip", group === item.id && "is-active")}
                  aria-pressed={group === item.id}
                  onClick={() => setGroup(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mcp-market-grid">
            {visible.map((entry) => {
              const has = installed(entry.url, entry.command);
              return (
                <article className={cx("mcp-card", has && "is-added")} key={entry.id}>
                  <div className="mcp-card-head">
                    <h3 className="mcp-card-name">{entry.name}</h3>
                    <span className="mcp-card-pub">{entry.publisher}</span>
                  </div>
                  <p className="mcp-card-desc">{entry.description}</p>
                  <div className="mcp-card-foot">
                    <span className="mcp-badge">
                      {entry.transport === "http" ? "Remote" : "Local"}
                    </span>
                    <span className="mcp-badge is-quiet">{AUTH_LABEL[entry.auth]}</span>
                    <button
                      type="button"
                      className={cx("mcp-add", has ? "is-added" : "button-primary")}
                      onClick={() => install(entry)}
                      disabled={has}
                    >
                      {has ? (
                        <>
                          <Icon name="check" size={12} /> Added
                        </>
                      ) : (
                        "Add"
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {visible.length === 0 && (
            <p className="mcp-market-empty">
              {MCP_CATALOG.length === 0
                ? "No servers ship with this build. Add one by hand below."
                : `No server matches “${query.trim()}”. Clear the search or pick another kind.`}
            </p>
          )}

          <p className="mcp-market-note">
            Every server in this list is published by its vendor or the MCP project. A keyed
            server needs its key in the environment before it connects.
          </p>
        </section>
      )}

      <section className="mm-servers" aria-labelledby="servers-title">
        <div className="mm-servers-head">
          <h2 id="servers-title">Your servers</h2>
          <span className="mm-servers-meta">
            {state.mcpServers.filter((server) => server.enabled).length} of{" "}
            {state.mcpServers.length} on
          </span>
        </div>

        <div className="mm-list">
          {state.mcpServers.map((server) => (
            <div className={cx("mm-row", !server.enabled && "is-off")} key={server.id}>
              <div className="mm-row-main">
                <div className="mm-row-title">
                  <span className="mm-row-name">{server.name}</span>
                  <span className="mm-badge">{server.transport === "http" ? "remote" : "local"}</span>
                  {server.enabled ? (
                    <span
                      className={cx(
                        "mm-state",
                        server.status === "connected" && "is-ok",
                        server.status === "error" && "is-err",
                      )}
                    >
                      {STATUS_LABEL[server.status]}
                    </span>
                  ) : (
                    <span className="mm-state is-off">Off</span>
                  )}
                </div>
                <div className="mm-row-detail mono">
                  {server.transport === "http" ? server.url : server.command}
                </div>
                {server.detail && (
                  <div className={cx("mm-row-note", server.status === "error" && "is-err")}>
                    {server.detail}
                    {server.checkedAt ? `, checked ${timeAgo(server.checkedAt)}` : ""}
                  </div>
                )}
              </div>
              <div className="mm-row-actions">
                <button
                  type="button"
                  className="button-quiet small"
                  onClick={() => test(server)}
                  disabled={testing === server.id}
                >
                  {testing === server.id ? "Testing" : "Test"}
                </button>
                <button
                  type="button"
                  className="button-quiet small"
                  onClick={() => updateMcp(server.id, { enabled: !server.enabled })}
                >
                  {server.enabled ? "Turn off" : "Turn on"}
                </button>
                <button
                  type="button"
                  className="icon-button danger-hover"
                  aria-label={`Remove ${server.name}`}
                  onClick={() => {
                    deleteMcp(server.id);
                    notify(`${server.name} removed`);
                  }}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          ))}

          {state.mcpServers.length === 0 && (
            <p className="mm-empty">
              Nothing added yet. Pick one from the market, or add a server you already run.
            </p>
          )}
        </div>

        {adding ? (
          <div className="mm-form">
            <div className="field-row">
              <label className="field">
                <span>Name</span>
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="my-server"
                  autoFocus
                />
              </label>
              <div className="field">
                <span>Kind</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={cx(draft.transport === "http" && "is-active")}
                    onClick={() => setDraft({ ...draft, transport: "http" })}
                  >
                    Remote
                  </button>
                  <button
                    type="button"
                    className={cx(draft.transport === "stdio" && "is-active")}
                    onClick={() => setDraft({ ...draft, transport: "stdio" })}
                  >
                    Local
                  </button>
                </div>
              </div>
            </div>

            {draft.transport === "http" ? (
              <label className="field">
                <span>Endpoint URL</span>
                <input
                  value={draft.url}
                  onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                  placeholder="https://mcp.example.com/mcp"
                  spellCheck={false}
                />
              </label>
            ) : (
              <label className="field">
                <span>Command</span>
                <input
                  value={draft.command}
                  onChange={(event) => setDraft({ ...draft, command: event.target.value })}
                  placeholder="npx -y @modelcontextprotocol/server-filesystem ~/dev"
                  spellCheck={false}
                />
              </label>
            )}

            <div className="mm-form-actions">
              <button type="button" className="button-primary" onClick={submit}>
                Add server
              </button>
              <button
                type="button"
                className="button-quiet"
                onClick={() => {
                  setAdding(false);
                  setDraft(EMPTY);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mm-add-row">
            <button type="button" className="button-quiet" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} /> Add a server by hand
            </button>
            {byId.size === 0 && (
              <span className="mm-add-hint">Most people start with GitHub or Filesystem.</span>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
