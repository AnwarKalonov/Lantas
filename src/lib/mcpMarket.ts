import { httpFetch } from "./providers";
import { inTauri } from "./native";
import type { CatalogCategory, CatalogEntry } from "./mcpCatalog";

/**
 * Live MCP market backed by the Official MCP Registry.
 *
 * The registry (registry.modelcontextprotocol.io) is the keyless, CC0 catalog
 * run by the MCP project. Its /v0.1/servers endpoint returns every published
 * server with packages and remote endpoints. Lantas normalizes each row into a
 * CatalogEntry so the rest of the market (add, test, chat tools) works the
 * same for the featured set and the live catalog.
 *
 * Browser preview uses a small dev proxy from vite.config.ts to avoid CORS;
 * the desktop app calls the registry through the native HTTP client.
 */

const REGISTRY_DIRECT = "https://registry.modelcontextprotocol.io";
const REGISTRY_PROXY = "/mcp-registry";

function registryBase(): string {
  if (inTauri()) return REGISTRY_DIRECT;
  if (typeof import.meta !== "undefined" && import.meta.env?.DEV) return REGISTRY_PROXY;
  return REGISTRY_DIRECT;
}

export interface RegistryPage {
  servers: CatalogEntry[];
  nextCursor: string | null;
  /** Number of rows in this page. */
  count: number;
}

interface RawPackage {
  registryType?: unknown;
  identifier?: unknown;
  version?: unknown;
  runtimeHint?: unknown;
  transport?: { type?: unknown } | undefined;
  packageArguments?: unknown;
  environmentVariables?: unknown;
}

interface RawRemote {
  type?: unknown;
  url?: unknown;
  headers?: unknown;
}

interface RawServer {
  server?: {
    name?: unknown;
    title?: unknown;
    description?: unknown;
    version?: unknown;
    repository?: { url?: unknown } | undefined;
    websiteUrl?: unknown;
    packages?: unknown;
    remotes?: unknown;
  };
  _meta?: Record<string, unknown>;
}

const HOST_WORDS = new Set([
  "io",
  "com",
  "org",
  "net",
  "ai",
  "sh",
  "dev",
  "app",
  "ac",
  "co",
  "xyz",
  "gg",
  "me",
  "cloud",
  "tech",
  "tools",
  "run",
]);

function titleCase(value: string): string {
  return value
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/** A readable publisher from the registry's reverse-DNS / GitHub name. */
export function publisherFromName(name: string): string {
  const space = name.split("/")[0] ?? name;
  const parts = space.split(".").filter(Boolean);
  // io.github.user -> user ; com.acme -> acme ; ai.inference -> inference
  const meaningful = parts.filter((part) => !HOST_WORDS.has(part.toLowerCase()));
  const picked = meaningful[meaningful.length - 1] ?? parts[parts.length - 1] ?? space;
  return titleCase(picked);
}

function serverTitle(raw: NonNullable<RawServer["server"]>, name: string): string {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (title) return title.slice(0, 80);
  const tail = name.split("/").slice(1).join("/") || name;
  return titleCase(tail.split("@")[0]);
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function shellQuote(value: string): string {
  if (/^[a-zA-Z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Guesses a category from a server's name and description. */
export function categoryForText(...parts: string[]): CatalogCategory {
  const text = parts.join(" ").toLowerCase();
  const has = (pattern: RegExp) => pattern.test(text);
  if (
    has(
      /\b(git|github|gitlab|code|repo|program|dev|build|test|lint|deploy|docker|kubernetes|k8s|npm|package|compiler|ci|cd|pull request|issue|sentry|vercel|cloudflare|server|terminal|filesystem|file system)\b/,
    )
  ) {
    if (has(/\b(sentry|datadog|grafana|observability|monitor|metrics?|logs?|tracing)\b/)) {
      return "observability";
    }
    return "code";
  }
  if (
    has(
      /\b(sql|database|postgres|postgresql|sqlite|mysql|mongo|mongodb|supabase|redis|analytics|data|csv|spreadsheet|excel|table|warehouse|bigquery|snowflake|dataset|finance|stripe|payments?)\b/,
    )
  ) {
    return "data";
  }
  if (
    has(
      /\b(design|figma|image|photo|video|audio|music|canvas|3d|render|svg|diagram|ui|ux|icons?|sketch|canva)\b/,
    )
  ) {
    return "design";
  }
  if (
    has(
      /\b(web|browser|search|fetch|scrape|crawl|http|url|seo|news|weather|maps?|location|travel|rss|social|twitter|x\.com|linkedin|reddit|youtube)\b/,
    )
  ) {
    return "web";
  }
  if (
    has(
      /\b(monitor|observability|sentry|datadog|grafana|prometheus|logging|logs?|metrics?|traces?|alert|incident|infra|uptime|status)\b/,
    )
  ) {
    return "observability";
  }
  if (
    has(
      /\b(email|mail|gmail|calendar|slack|discord|teams|notion|linear|jira|atlassian|asana|trello|task|todo|notes?|docs?|document|meeting|calendar|contacts?|crm|salesforce|hubspot|workspace|productivity|reminder|schedule|poll)\b/,
    )
  ) {
    return "productivity";
  }
  return "other";
}

function argsOf(pkg: RawPackage): string {
  const list = Array.isArray(pkg.packageArguments) ? pkg.packageArguments : [];
  const out: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const arg = item as Record<string, unknown>;
    const value = typeof arg.value === "string" ? arg.value : "";
    const name = typeof arg.name === "string" ? arg.name : "";
    if (arg.type === "named" && name) {
      out.push(`--${name}`);
      if (value) out.push(shellQuote(value));
    } else if (arg.type === "flag" && name) {
      out.push(value ? `--${name}=${shellQuote(value)}` : `--${name}`);
    } else if (value) {
      out.push(shellQuote(value));
    }
  }
  return out.length ? ` ${out.join(" ")}` : "";
}

/** Turns one registry package into the command that runs it on this Mac. */
export function commandForPackage(pkg: RawPackage): string | null {
  if (!pkg || typeof pkg !== "object") return null;
  const identifier = typeof pkg.identifier === "string" ? pkg.identifier.trim() : "";
  if (!identifier) return null;
  const type = String(pkg.registryType ?? "").toLowerCase();
  const hint = String(pkg.runtimeHint ?? "").toLowerCase();
  const extra = argsOf(pkg);
  const quoted = shellQuote(identifier);
  if (type === "npm") {
    const runner = hint === "bun" ? "bunx" : hint === "pnpm" ? "pnpm dlx" : hint === "yarn" ? "yarn dlx" : "npx -y";
    return `${runner} ${quoted}${extra}`;
  }
  if (type === "pypi") {
    return `uvx ${quoted}${extra}`;
  }
  if (type === "oci") {
    return `docker run -i --rm ${quoted}${extra}`;
  }
  if (type === "nuget") {
    return `dnx ${quoted}${extra}`;
  }
  if (type === "cargo") {
    return `cargo run --quiet -- ${quoted}${extra}`;
  }
  if (type === "go") {
    return `go run ${quoted}${extra}`;
  }
  // mcpb bundles are installed by a desktop client, not a shell command.
  return null;
}

/** First required environment variable a package reads, for the badge. */
function secretEnvName(pkg: RawPackage): string | undefined {
  const list = Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const env = item as Record<string, unknown>;
    if (typeof env.name === "string" && env.name.trim()) return env.name.trim();
  }
  return undefined;
}

function remoteHasSecretHeader(remote: RawRemote): boolean {
  const list = Array.isArray(remote.headers) ? remote.headers : [];
  return list.some((item) => {
    if (!item || typeof item !== "object") return false;
    const header = item as Record<string, unknown>;
    return Boolean(header.isSecret);
  });
}

/** Converts one official registry row into a Lantas catalog entry. */
export function normalizeRegistryServer(row: RawServer): CatalogEntry | null {
  const raw = row?.server;
  if (!raw || typeof raw.name !== "string" || !raw.name.trim()) return null;
  const name = raw.name.trim();
  const status = (
    row._meta?.["io.modelcontextprotocol.registry/official"] as
      | { status?: string; isLatest?: boolean }
      | undefined
  )?.status;
  if (status && status !== "active") return null;

  const title = serverTitle(raw, name);
  const description =
    (typeof raw.description === "string" && raw.description.trim()) ||
    `${title} MCP server from the official registry.`;
  const version = typeof raw.version === "string" ? raw.version : undefined;
  const repository =
    typeof raw.repository?.url === "string" ? raw.repository.url : undefined;
  const publisher = publisherFromName(name);
  const category = categoryForText(name, title, description);
  const id = `reg-${slug(name) || slug(title)}`;

  const remotes = Array.isArray(raw.remotes) ? (raw.remotes as RawRemote[]) : [];
  const remote = remotes.find(
    (item) => item && typeof item.url === "string" && /^https?:\/\//i.test(item.url),
  );
  if (remote && typeof remote.url === "string") {
    const secret = remoteHasSecretHeader(remote);
    return {
      id,
      name: title,
      publisher,
      description: description.slice(0, 260),
      category,
      transport: "http",
      url: remote.url,
      auth: secret ? "token" : "none",
      docs: repository ?? (typeof raw.websiteUrl === "string" ? raw.websiteUrl : undefined),
      version,
      repository,
      source: "registry",
    };
  }

  const packages = Array.isArray(raw.packages) ? (raw.packages as RawPackage[]) : [];
  for (const pkg of packages) {
    const command = commandForPackage(pkg);
    if (!command) continue;
    const keyName = secretEnvName(pkg);
    return {
      id,
      name: title,
      publisher,
      description: description.slice(0, 260),
      category,
      transport: "stdio",
      command,
      auth: keyName ? "token" : "none",
      keyName,
      docs: repository ?? (typeof raw.websiteUrl === "string" ? raw.websiteUrl : undefined),
      version,
      repository,
      source: "registry",
    };
  }
  return null;
}

export interface FetchMarketOptions {
  query?: string;
  cursor?: string | null;
  limit?: number;
}

/** One page from the Official MCP Registry. */
export async function fetchMcpMarket(
  options: FetchMarketOptions = {},
): Promise<RegistryPage> {
  const limit = Math.min(100, Math.max(1, options.limit ?? 100));
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  params.set("version", "latest");
  const term = (options.query ?? "").trim();
  // The registry needs at least 3 characters for a server-side search.
  if (term.length >= 3) params.set("search", term);
  if (options.cursor) params.set("cursor", options.cursor);
  const url = `${registryBase()}/v0.1/servers?${params.toString()}`;
  const response = await httpFetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "The MCP registry is busy. Wait a moment and try again."
        : `The MCP registry answered ${response.status}.`,
    );
  }
  const data = (await response.json()) as {
    servers?: RawServer[];
    metadata?: { nextCursor?: string | null; count?: number };
  };
  const seen = new Set<string>();
  const servers: CatalogEntry[] = [];
  for (const row of data.servers ?? []) {
    const entry = normalizeRegistryServer(row);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    servers.push(entry);
  }
  return {
    servers,
    nextCursor:
      typeof data.metadata?.nextCursor === "string" && data.metadata.nextCursor
        ? data.metadata.nextCursor
        : null,
    count: servers.length,
  };
}
