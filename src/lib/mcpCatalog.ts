import type { McpTransport } from "./types";

/**
 * Public MCP servers, one click to add.
 *
 * These are servers other agent products connect to: a plugin in those
 * products is an MCP server plus a prompt bundle, and Lantas has prompt
 * bundles in Skills. Every endpoint and package below is the vendor's or the
 * MCP project's documented one.
 *
 * Remote servers authenticate on the first connection (OAuth in a browser, or
 * a key in an Authorization header). Local servers are processes the desktop
 * app starts; a browser tab cannot spawn them.
 */

export type CatalogAuth = "oauth" | "token" | "none";

export type CatalogCategory =
  | "code"
  | "productivity"
  | "data"
  | "design"
  | "observability"
  | "web"
  | "local"
  | "other";

export interface CatalogEntry {
  id: string;
  name: string;
  publisher: string;
  description: string;
  category: CatalogCategory;
  transport: McpTransport;
  url?: string;
  command?: string;
  auth: CatalogAuth;
  /** What the key is for, when auth is `token`. */
  keyName?: string;
  docs?: string;
  /** True for the hand-picked entries below; live registry rows leave it off. */
  featured?: boolean;
  /** Official registry package version, when the row came from the registry. */
  version?: string;
  /** Source repository from the registry, when known. */
  repository?: string;
  /** Where the row came from: `curated` or `registry`. */
  source?: "curated" | "registry";
}

/** Filter chips. A chip covers one or more catalogue categories. */
export const MARKET_GROUPS: Array<{
  id: string;
  label: string;
  categories: CatalogCategory[];
}> = [
  { id: "all", label: "All", categories: [] },
  { id: "dev", label: "Code", categories: ["code", "local"] },
  { id: "data", label: "Data", categories: ["data"] },
  { id: "productivity", label: "Work", categories: ["productivity"] },
  { id: "web", label: "Web", categories: ["web"] },
  { id: "design", label: "Design", categories: ["design"] },
  { id: "ops", label: "Ops", categories: ["observability"] },
  { id: "other", label: "More", categories: ["other"] },
];

export const MCP_CATALOG: CatalogEntry[] = [
  /* ------------------------------------------------------------- code */
  {
    id: "github",
    name: "GitHub",
    publisher: "GitHub",
    description: "Repositories, issues, pull requests, Actions and code security.",
    category: "code",
    transport: "http",
    url: "https://api.githubcopilot.com/mcp/",
    auth: "oauth",
    docs: "https://github.com/github/github-mcp-server",
  },
  {
    id: "gitlab",
    name: "GitLab",
    publisher: "GitLab",
    description: "Projects, merge requests, issues and pipelines.",
    category: "code",
    transport: "http",
    url: "https://mcp.gitlab.com/mcp",
    auth: "oauth",
    docs: "https://docs.gitlab.com/ee/user/gitlab_duo/model_context_protocol/",
  },
  {
    id: "vercel",
    name: "Vercel",
    publisher: "Vercel",
    description: "Projects, deployments, logs and documentation search.",
    category: "code",
    transport: "http",
    url: "https://mcp.vercel.com",
    auth: "oauth",
    docs: "https://vercel.com/docs/agent-resources/vercel-mcp",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    publisher: "Cognition",
    description: "Ask about any public repository. No account needed.",
    category: "code",
    transport: "http",
    url: "https://mcp.deepwiki.com/mcp",
    auth: "none",
  },
  {
    id: "context7",
    name: "Context7",
    publisher: "Upstash",
    description: "Current documentation for a library instead of a remembered version.",
    category: "code",
    transport: "http",
    url: "https://mcp.context7.com/mcp",
    auth: "token",
    keyName: "CONTEXT7_API_KEY",
    docs: "https://context7.com",
  },

  /* ------------------------------------------------------------- data */
  {
    id: "supabase",
    name: "Supabase",
    publisher: "Supabase",
    description: "Tables, project settings and queries; scope it with project_ref.",
    category: "data",
    transport: "http",
    url: "https://mcp.supabase.com/mcp",
    auth: "oauth",
    docs: "https://supabase.com/docs/guides/getting-started/mcp",
  },
  {
    id: "stripe",
    name: "Stripe",
    publisher: "Stripe",
    description: "The Stripe API plus a search over Stripe's documentation.",
    category: "data",
    transport: "http",
    url: "https://mcp.stripe.com",
    auth: "oauth",
    docs: "https://docs.stripe.com/mcp",
  },
  {
    id: "postgres",
    name: "Postgres",
    publisher: "MCP project",
    description: "Read-only SQL over a connection string, with the schema in reach.",
    category: "data",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-postgres postgresql://localhost/mydb",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/postgres",
  },
  {
    id: "sqlite",
    name: "SQLite",
    publisher: "MCP project",
    description: "Query and inspect a local SQLite database file.",
    category: "data",
    transport: "stdio",
    command: "uvx mcp-server-sqlite --db-path ./data.db",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/sqlite",
  },

  /* ------------------------------------------------------- productivity */
  {
    id: "linear",
    name: "Linear",
    publisher: "Linear",
    description: "Find, create and update issues, projects and comments.",
    category: "productivity",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    auth: "oauth",
    docs: "https://linear.app/docs/mcp",
  },
  {
    id: "notion",
    name: "Notion",
    publisher: "Notion",
    description: "Search the workspace, read and edit pages and databases.",
    category: "productivity",
    transport: "http",
    url: "https://mcp.notion.com/mcp",
    auth: "oauth",
    docs: "https://developers.notion.com/docs/mcp",
  },
  {
    id: "slack",
    name: "Slack",
    publisher: "Slack",
    description: "Search messages and channels the signed-in member can read.",
    category: "productivity",
    transport: "http",
    url: "https://mcp.slack.com/mcp",
    auth: "oauth",
  },
  {
    id: "atlassian",
    name: "Jira and Confluence",
    publisher: "Atlassian",
    description: "Rovo: issues, pages and Bitbucket through one server.",
    category: "productivity",
    transport: "http",
    url: "https://mcp.atlassian.com/v2/mcp",
    auth: "oauth",
    docs: "https://support.atlassian.com/atlassian-rovo-mcp-server/",
  },

  /* -------------------------------------------------------------- web */
  {
    id: "cloudflare",
    name: "Cloudflare",
    publisher: "Cloudflare",
    description: "Workers, KV, R2, DNS and the rest of the Cloudflare API.",
    category: "web",
    transport: "http",
    url: "https://mcp.cloudflare.com/mcp",
    auth: "oauth",
    docs: "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
  },
  {
    id: "brave-search",
    name: "Brave Search",
    publisher: "Brave",
    description: "Web and local search results, without a page snapshot.",
    category: "web",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-brave-search",
    auth: "token",
    keyName: "BRAVE_API_KEY",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search",
  },
  {
    id: "google-maps",
    name: "Google Maps",
    publisher: "Google",
    description: "Places, directions and distance between real addresses.",
    category: "web",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-google-maps",
    auth: "token",
    keyName: "GOOGLE_MAPS_API_KEY",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/google-maps",
  },
  {
    id: "fetch",
    name: "Fetch",
    publisher: "MCP project",
    description: "Fetch a URL and turn the page into clean Markdown.",
    category: "web",
    transport: "stdio",
    command: "uvx mcp-server-fetch",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/fetch",
  },

  /* ----------------------------------------------------------- design */
  {
    id: "figma",
    name: "Figma",
    publisher: "Figma",
    description: "Read frame and component context from a design file.",
    category: "design",
    transport: "http",
    url: "https://mcp.figma.com/mcp",
    auth: "oauth",
    docs: "https://help.figma.com/hc/en-us/articles/32132100833559",
  },

  /* -------------------------------------------------------------- ops */
  {
    id: "sentry",
    name: "Sentry",
    publisher: "Sentry",
    description: "Errors, issues and traces, scoped to an organisation or project.",
    category: "observability",
    transport: "http",
    url: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
    docs: "https://mcp.sentry.dev/",
  },

  /* -------------------------------------------------------- local tools */
  {
    id: "filesystem",
    name: "Filesystem",
    publisher: "MCP project",
    description: "Read and write the folders you name. Runs on your machine.",
    category: "local",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-filesystem .",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
  },
  {
    id: "git",
    name: "Git",
    publisher: "MCP project",
    description: "Status, diff, log and commits for a local repository.",
    category: "local",
    transport: "stdio",
    command: "uvx mcp-server-git",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/git",
  },
  {
    id: "memory",
    name: "Memory",
    publisher: "MCP project",
    description: "A knowledge graph that survives between chats.",
    category: "local",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-memory",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
  },
  {
    id: "sequential-thinking",
    name: "Sequential thinking",
    publisher: "MCP project",
    description: "A scratchpad for long, revisable chains of reasoning.",
    category: "local",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-sequential-thinking",
    auth: "none",
  },
  {
    id: "time",
    name: "Time",
    publisher: "MCP project",
    description: "Current time and timezone conversion, without guessing.",
    category: "local",
    transport: "stdio",
    command: "uvx mcp-server-time",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/time",
  },
  {
    id: "playwright",
    name: "Playwright",
    publisher: "Microsoft",
    description: "Drive a second browser for tests and screenshots.",
    category: "local",
    transport: "stdio",
    command: "npx -y @playwright/mcp@latest",
    auth: "none",
    docs: "https://github.com/microsoft/playwright-mcp",
  },
  {
    id: "puppeteer",
    name: "Puppeteer",
    publisher: "MCP project",
    description: "A headless Chrome for scraping and page checks.",
    category: "local",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-puppeteer",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/puppeteer",
  },
  {
    id: "everything",
    name: "Everything",
    publisher: "MCP project",
    description: "A test server with one of every tool shape. Good for a first run.",
    category: "local",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-everything",
    auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/everything",
  },
];

export const AUTH_LABEL: Record<CatalogAuth, string> = {
  oauth: "Sign in",
  token: "API key",
  none: "No account",
};

/** A short, honest note for the add toast. */
export function installNote(entry: CatalogEntry): string {
  if (entry.transport === "stdio") {
    return "Lantas runs it on this Mac with Test or during a chat.";
  }
  if (entry.auth === "oauth") return "Sign in the first time it connects.";
  if (entry.auth === "token") return `Needs ${entry.keyName ?? "an API key"}.`;
  return "No account needed.";
}
