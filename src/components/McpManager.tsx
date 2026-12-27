import { useEffect, useMemo, useRef, useState } from "react";
import { AUTH_LABEL, MARKET_GROUPS, MCP_CATALOG, installNote } from "../lib/mcpCatalog";
import type { CatalogEntry } from "../lib/mcpCatalog";
import { fetchMcpMarket } from "../lib/mcpMarket";
import { listMcpTools, parseMcpConfig } from "../lib/mcp";
import { inTauri } from "../lib/native";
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
  /** One KEY=value per line, for a local server's environment. */
  env: string;
}

const EMPTY: Draft = { name: "", transport: "stdio", url: "", command: "", env: "" };

/** Reads `KEY=value` lines into the server's environment. */
function parseEnvLines(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!key) continue;
    env[key] = value.replace(/^(['"])(.*)\1$/, "$2");
  }
  return env;
}

/** A plain server name from the command or URL when the name is left empty. */
function suggestName(command: string, url: string): string {
  const clean = (value: string) =>
    value
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase();
  const cmd = command.trim();
  if (cmd) {
    // Prefer a package-looking token, e.g. @modelcontextprotocol/server-filesystem.
    const tokens = cmd.split(/\s+/);
    const pkg =
      tokens.find((token) => /^@[\w.-]+\/[\w.-]+/.test(token)) ??
      tokens.find((token) => token.includes("/") && !token.startsWith("~")) ??
      tokens.find((token) => /^[\w.-]+$/.test(token) && !["npx", "-y", "uvx", "node", "python", "python3", "pip", "docker", "run", "mcp", "stdio"].includes(token.toLowerCase()));
    if (pkg) {
      const withoutVersion = pkg.replace(/@[\d^~][\w.^~-]*$/, "");
      const leaf = withoutVersion.split("/").filter(Boolean).pop() ?? withoutVersion;
      const name = clean(leaf.replace(/^(?:server|mcp)[-_]?/i, "")).slice(0, 40);
      if (name) return name;
    }
  }
  const raw = url.trim();
  if (raw) {
    try {
      const host = new URL(raw).hostname.replace(/^www\./, "");
      const name = clean(host.split(".")[0] ?? "").slice(0, 40);
      if (name) return name;
    } catch {
      /* not a URL yet */
    }
  }
  return "";
}

const STATUS_LABEL: Record<McpServer["status"], string> = {
  connected: "Connected",
  error: "Needs a fix",
  untested: "Not tested",
};

/** Featured entries carry a marker so the card can show a Featured badge. */
const FEATURED: CatalogEntry[] = MCP_CATALOG.map((entry) => ({
  ...entry,
  featured: true,
  source: "curated" as const,
}));

function serverName(entry: CatalogEntry) {
  return entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function matchesQuery(entry: CatalogEntry, term: string) {
  if (!term) return true;
  return `${entry.name} ${entry.publisher} ${entry.description} ${entry.category} ${
    entry.command ?? ""
  } ${entry.url ?? ""}`
    .toLowerCase()
    .includes(term);
}

function matchesGroup(entry: CatalogEntry, group: string) {
  const filter = MARKET_GROUPS.find((item) => item.id === group);
  if (!filter || filter.categories.length === 0) return true;
  return filter.categories.includes(entry.category);
}

/** Same server reached two ways (curated + registry) is listed once. */
function targetKey(entry: CatalogEntry): string {
  if (entry.transport === "http") return `http:${(entry.url ?? "").replace(/\/+$/, "")}`;
  return `cmd:${(entry.command ?? "").trim()}`;
}

export function McpManager({ compact = false }: { compact?: boolean }) {
  const { state, addMcp, updateMcp, deleteMcp, notify } = useStore();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [group, setGroup] = useState("all");

  /* Live catalog from the Official MCP Registry. */
  const [live, setLive] = useState<CatalogEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestId = useRef(0);

  // Wait for typing to settle before asking the registry.
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // The compact manager (Settings → Integrations) only lists the user's own
    // servers, so it does not need to pull the public catalog.
    if (compact) return;
    const id = ++requestId.current;
    let alive = true;
    setLoading(true);
    setMarketError(null);
    setLive([]);
    setCursor(null);
    void fetchMcpMarket({ query: term, limit: 100 })
      .then((page) => {
        if (!alive || id !== requestId.current) return;
        setLive(page.servers);
        setCursor(page.nextCursor);
      })
      .catch((error) => {
        if (!alive || id !== requestId.current) return;
        setMarketError(
          error instanceof Error
            ? error.message
            : "Could not reach the Official MCP Registry.",
        );
        setLive([]);
        setCursor(null);
      })
      .finally(() => {
        if (alive && id === requestId.current) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [term, reloadToken, compact]);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchMcpMarket({ query: term, cursor, limit: 100 });
      setLive((current) => {
        const seen = new Set(current.map((entry) => entry.id));
        return [...current, ...page.servers.filter((entry) => !seen.has(entry.id))];
      });
      setCursor(page.nextCursor);
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Could not load more servers",
        "error",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const installed = (url?: string, command?: string) =>
    state.mcpServers.some((server) =>
      url ? server.url === url : command ? server.command === command : false,
    );

  const lowerTerm = term.toLowerCase();

  const featured = useMemo(
    () =>
      FEATURED.filter(
        (entry) => matchesGroup(entry, group) && matchesQuery(entry, lowerTerm),
      ),
    [group, lowerTerm],
  );

  const liveVisible = useMemo(() => {
    const featuredTargets = new Set(FEATURED.map(targetKey));
    return live.filter((entry) => {
      if (!matchesGroup(entry, group)) return false;
      if (featuredTargets.has(targetKey(entry))) return false;
      // The registry only searches names for 3+ characters. For shorter
      // queries, narrow the page Lantas already has.
      if (lowerTerm && lowerTerm.length < 3 && !matchesQuery(entry, lowerTerm)) return false;
      return true;
    });
  }, [live, group, lowerTerm]);

  const countLabel = loading
    ? "Loading the registry…"
    : `${featured.length} featured · ${liveVisible.length} live${
        cursor ? "+" : ""
      }${term ? ` for “${term}”` : ""}`;

  const test = async (server: McpServer) => {
    setTesting(server.id);
    try {
      if (server.transport === "stdio" && inTauri()) {
        const tools = await listMcpTools(server);
        const names = tools.slice(0, 3).map((tool) => tool.name);
        const detail =
          tools.length > 0
            ? `${tools.length} tool${tools.length === 1 ? "" : "s"}: ${names.join(", ")}${
                tools.length > 3 ? "…" : ""
              }`
            : "Connected. The server lists no tools.";
        updateMcp(server.id, { status: "connected", detail, checkedAt: Date.now() });
        notify(`${server.name} connected — ${detail}`);
        return;
      }
      if (server.transport === "stdio") {
        updateMcp(server.id, {
          status: "error",
          detail: "Local servers start in the desktop app. A browser tab cannot run one.",
          checkedAt: Date.now(),
        });
        notify("Local servers need the desktop app", "error");
        return;
      }
      if (!server.url) {
        updateMcp(server.id, { status: "error", detail: "No URL set", checkedAt: Date.now() });
        return;
      }

      const response = await httpFetch(server.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(server.headers ?? {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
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
      notify(
        accepted
          ? `${server.name} connected`
          : `${server.name} did not complete the handshake`,
        accepted ? "default" : "error",
      );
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

  const install = (entry: CatalogEntry) => {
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
          ? "Local server · runs when tested or called"
          : entry.auth === "token"
            ? `Needs ${entry.keyName ?? "an API key"}`
            : entry.auth === "oauth"
              ? "Sign in on the first connection"
              : "Not tested yet",
    });
    notify(`${entry.name} added. ${installNote(entry)}`);
  };

  const importConfig = () => {
    const file = state.workspace
      .filter((item) => !item.dir && /(^|\/)\.agents\/mcp\.json$/.test(item.path.replace(/\\/g, "/")))
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
    if (!file) {
      notify("Open a folder that has .agents/mcp.json to import it", "error");
      return;
    }
    try {
      const { servers, warnings } = parseMcpConfig(file.text);
      let added = 0;
      for (const entry of servers) {
        if (
          installed(entry.url, entry.command) ||
          state.mcpServers.some((server) => server.name === entry.name)
        ) {
          continue;
        }
        addMcp({
          id: uid("mcp"),
          name: entry.name,
          transport: entry.transport,
          url: entry.url,
          command: entry.command,
          headers: entry.headers,
          env: entry.env,
          enabled: true,
          status: "untested",
          detail: "Imported from .agents/mcp.json",
        });
        added += 1;
      }
      if (added) notify(`Imported ${added} server${added === 1 ? "" : "s"} from .agents/mcp.json`);
      else notify(warnings[0] || "Servers from .agents/mcp.json are already added", "error");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not read .agents/mcp.json", "error");
    }
  };

  const submit = () => {
    if (draft.transport === "http" && !draft.url.trim()) {
      notify("An HTTP server needs a URL", "error");
      return;
    }
    if (draft.transport === "stdio" && !draft.command.trim()) {
      notify("A local server needs a command", "error");
      return;
    }
    const name = draft.name.trim() || suggestName(draft.command, draft.url);
    if (!name) {
      notify("Give the server a name", "error");
      return;
    }
    if (state.mcpServers.some((server) => server.name === name)) {
      notify(`A server named ${name} is already added. Pick another name.`, "error");
      return;
    }
    const env = draft.transport === "stdio" ? parseEnvLines(draft.env) : {};
    const hasEnv = Object.keys(env).length > 0;
    addMcp({
      id: uid("mcp"),
      name,
      transport: draft.transport,
      url: draft.transport === "http" ? draft.url.trim() : undefined,
      command: draft.transport === "stdio" ? draft.command.trim() : undefined,
      env: hasEnv ? env : undefined,
      enabled: true,
      status: "untested",
      detail: hasEnv
        ? `Local server · ${Object.keys(env).length} environment variable${Object.keys(env).length === 1 ? "" : "s"}`
        : "Not tested yet",
    });
    setDraft(EMPTY);
    setAdding(false);
    notify(`${name} added`);
  };

  const renderCard = (entry: CatalogEntry) => {
    const has = installed(entry.url, entry.command);
    return (
      <article className={cx("mcp-card", has && "is-added")} key={entry.id}>
        <div className="mcp-card-head">
          <h3 className="mcp-card-name" title={entry.name}>
            {entry.name}
          </h3>
          <span className="mcp-card-pub">{entry.publisher}</span>
        </div>
        <p className="mcp-card-desc">{entry.description}</p>
        <div className="mcp-card-foot">
          {entry.featured ? (
            <span className="mcp-badge is-featured">Featured</span>
          ) : null}
          <span className="mcp-badge">{entry.transport === "http" ? "Remote" : "Local"}</span>
          <span className="mcp-badge is-quiet">{AUTH_LABEL[entry.auth]}</span>
          {entry.version ? (
            <span className="mcp-badge is-quiet">v{entry.version}</span>
          ) : null}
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
                Every server in the Official MCP Registry, plus hand-picked favourites. Remote
                servers connect over HTTP; local servers run on this Mac.
              </p>
            </div>
            <span className="mcp-market-count" aria-live="polite">
              {countLabel}
            </span>
          </div>

          <div className="mcp-market-tools">
            <label className="mcp-market-search">
              <Icon name="search" size={14} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search the Official MCP Registry — try “browser”"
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

          {featured.length > 0 && (
            <>
              <div className="mcp-market-subhead">
                <span>Featured</span>
                <span>{featured.length}</span>
              </div>
              <div className="mcp-market-grid">{featured.map(renderCard)}</div>
            </>
          )}

          <div className="mcp-market-subhead">
            <span>Official MCP Registry</span>
            <span>{loading ? "…" : `${liveVisible.length} shown`}</span>
          </div>

          {marketError && (
            <div className="mcp-market-error" role="status">
              <span>
                Could not reach the registry: {marketError} Featured servers still work below.
              </span>
              <button
                type="button"
                className="button-quiet small"
                onClick={() => setReloadToken((value) => value + 1)}
              >
                Try again
              </button>
            </div>
          )}

          {loading && liveVisible.length === 0 ? (
            <div className="mcp-market-loading" aria-label="Loading servers">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          ) : (
            <div className="mcp-market-grid">
              {liveVisible.map(renderCard)}
              {liveVisible.length === 0 && !loading && !marketError && (
                <p className="mcp-market-empty">
                  {term
                    ? `No server in this page matches “${term}”. Try another word or Load more.`
                    : "The registry returned no servers that fit this filter."}
                </p>
              )}
            </div>
          )}

          {cursor && !loading && (
            <div className="mcp-market-more">
              <button
                type="button"
                className="button-quiet"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                {loadingMore ? "Loading…" : "Load more servers"}
              </button>
            </div>
          )}

          {!cursor && !loading && liveVisible.length > 0 && (
            <p className="mcp-market-note">That is the end of the catalog for this search.</p>
          )}

          <p className="mcp-market-note">
            Live rows come from the Official MCP Registry (CC0, run by the MCP project). Some
            servers need an API key or a sign-in; the badge says which. Local servers need Node
            (<code>npx</code>), Python (<code>uvx</code>) or Docker on this Mac.
          </p>
        </section>
      )}

      <section className="mm-servers" aria-labelledby="servers-title">
        <div className="mm-servers-head">
          {compact ? <h3 id="servers-title">Your servers</h3> : <h2 id="servers-title">Your servers</h2>}
          <span className="mm-servers-meta">
            {state.mcpServers.filter((server) => server.enabled).length} of{" "}
            {state.mcpServers.length} on
          </span>
          <button type="button" className="button-quiet small" onClick={importConfig}>
            Import .agents/mcp.json
          </button>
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
                  onClick={() => void test(server)}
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
          <form
            className="mm-form mm-custom"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="mm-custom-head">
              <h3>Custom MCP</h3>
              <p>
                {draft.transport === "stdio"
                  ? "Runs on this computer. Every chat on your account can use its tools while Lantas is open here."
                  : "A hosted MCP server reached over HTTP. Lantas calls it through its own network bridge."}
              </p>
            </div>

            <div className="field-row">
              <div className="field">
                <span>Source</span>
                <div className="segmented mm-source" role="group" aria-label="Server source">
                  <button
                    type="button"
                    className={cx(draft.transport === "stdio" && "is-active")}
                    aria-pressed={draft.transport === "stdio"}
                    onClick={() => setDraft({ ...draft, transport: "stdio" })}
                  >
                    This computer
                  </button>
                  <button
                    type="button"
                    className={cx(draft.transport === "http" && "is-active")}
                    aria-pressed={draft.transport === "http"}
                    onClick={() => setDraft({ ...draft, transport: "http" })}
                  >
                    Remote
                  </button>
                </div>
              </div>
              <label className="field">
                <span>Name</span>
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder={
                    draft.transport === "stdio" ? "filesystem" : "my-remote-server"
                  }
                  autoFocus
                />
              </label>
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
              <>
                <label className="field">
                  <span>Command</span>
                  <input
                    value={draft.command}
                    onChange={(event) => setDraft({ ...draft, command: event.target.value })}
                    placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                  />
                </label>
                <label className="field">
                  <span>Environment variables (optional)</span>
                  <textarea
                    value={draft.env}
                    onChange={(event) => setDraft({ ...draft, env: event.target.value })}
                    placeholder="API_KEY=…"
                    rows={2}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="mm-env"
                  />
                </label>
                <p className="mm-form-hint">
                  One per line as <code>KEY=value</code>. Empty values and lines without{" "}
                  <code>=</code> are ignored. The command runs with <code>npx</code>,{" "}
                  <code>uvx</code> or <code>docker</code> from your login shell.
                </p>
              </>
            )}

            <div className="mm-form-actions">
              <button type="submit" className="button-primary">
                Add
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
          </form>
        ) : (
          <div className="mm-add-row">
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                setDraft(EMPTY);
                setAdding(true);
              }}
            >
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
