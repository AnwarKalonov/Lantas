import { httpFetch } from "./providers";

const KEY = "lantas.composio.v1";
const AUTH_CACHE = "lantas.composio.auth.v1";
const DEVICE_KEY = "lantas.device.v1";
const ROUTER_KEY = "lantas.composio.router.v1";
const BASE = "https://backend.composio.dev/api/v3.1";

export interface ComposioConfig {
  apiKey: string;
  userId: string;
  /** A personal key (uak_) opens this person's own Composio For You apps. */
  personal?: boolean;
  orgId?: string;
  orgName?: string;
  projectId?: string;
  forYouUserId?: string;
}

export interface ComposioOrganization {
  id: string;
  name: string;
}

export interface PersonalScope {
  orgId: string;
  orgName: string;
  projectId: string;
  forYouUserId: string;
}

export interface Connection {
  id: string;
  toolkit: string;
  status: string;
  userId?: string;
  createdAt?: number;
}

export type IntegrationCategory =
  | "Communication"
  | "Productivity"
  | "Developer"
  | "CRM"
  | "Storage"
  | "Social";

export interface IntegrationApp {
  slug: string;
  name: string;
  blurb: string;
  category: IntegrationCategory;
  icon: string;
  domain: string;
}

export const CATALOG: IntegrationApp[] = [
  { slug: "gmail", name: "Gmail", blurb: "Read, search and send mail", category: "Communication", icon: "gmail", domain: "gmail.com" },
  { slug: "slack", name: "Slack", blurb: "Channels, DMs and search", category: "Communication", icon: "slack", domain: "slack.com" },
  { slug: "discord", name: "Discord", blurb: "Servers, channels and DMs", category: "Communication", icon: "discord", domain: "discord.com" },
  { slug: "telegram", name: "Telegram", blurb: "Chats and channels", category: "Communication", icon: "telegram", domain: "telegram.org" },
  { slug: "whatsapp", name: "WhatsApp", blurb: "Messages and contacts", category: "Communication", icon: "whatsapp", domain: "whatsapp.com" },
  { slug: "outlook", name: "Outlook", blurb: "Mail and calendar", category: "Communication", icon: "microsoftoutlook", domain: "outlook.com" },
  { slug: "intercom", name: "Intercom", blurb: "Customer conversations", category: "Communication", icon: "intercom", domain: "intercom.com" },
  { slug: "zendesk", name: "Zendesk", blurb: "Support tickets", category: "Communication", icon: "zendesk", domain: "zendesk.com" },

  { slug: "notion", name: "Notion", blurb: "Pages and databases", category: "Productivity", icon: "notion", domain: "notion.so" },
  { slug: "googlecalendar", name: "Calendar", blurb: "Events and availability", category: "Productivity", icon: "googlecalendar", domain: "calendar.google.com" },
  { slug: "googledrive", name: "Drive", blurb: "Files, docs and sheets", category: "Productivity", icon: "googledrive", domain: "drive.google.com" },
  { slug: "airtable", name: "Airtable", blurb: "Records and bases", category: "Productivity", icon: "airtable", domain: "airtable.com" },
  { slug: "trello", name: "Trello", blurb: "Boards, lists and cards", category: "Productivity", icon: "trello", domain: "trello.com" },
  { slug: "asana", name: "Asana", blurb: "Tasks and projects", category: "Productivity", icon: "asana", domain: "asana.com" },
  { slug: "monday", name: "monday.com", blurb: "Boards and workflows", category: "Productivity", icon: "mondaydotcom", domain: "monday.com" },
  { slug: "clickup", name: "ClickUp", blurb: "Tasks, docs and goals", category: "Productivity", icon: "clickup", domain: "clickup.com" },
  { slug: "todoist", name: "Todoist", blurb: "Tasks and projects", category: "Productivity", icon: "todoist", domain: "todoist.com" },

  { slug: "github", name: "GitHub", blurb: "Repos, issues and PRs", category: "Developer", icon: "github", domain: "github.com" },
  { slug: "linear", name: "Linear", blurb: "Issues and cycles", category: "Developer", icon: "linear", domain: "linear.app" },
  { slug: "jira", name: "Jira", blurb: "Tickets and sprints", category: "Developer", icon: "jira", domain: "atlassian.com" },
  { slug: "sentry", name: "Sentry", blurb: "Errors and releases", category: "Developer", icon: "sentry", domain: "sentry.io" },
  { slug: "vercel", name: "Vercel", blurb: "Deployments and projects", category: "Developer", icon: "vercel", domain: "vercel.com" },
  { slug: "supabase", name: "Supabase", blurb: "Projects and tables", category: "Developer", icon: "supabase", domain: "supabase.com" },

  { slug: "hubspot", name: "HubSpot", blurb: "Contacts, deals and tickets", category: "CRM", icon: "hubspot", domain: "hubspot.com" },
  { slug: "salesforce", name: "Salesforce", blurb: "Leads and opportunities", category: "CRM", icon: "salesforce", domain: "salesforce.com" },
  { slug: "pipedrive", name: "Pipedrive", blurb: "Deals and pipelines", category: "CRM", icon: "pipedrive", domain: "pipedrive.com" },

  { slug: "dropbox", name: "Dropbox", blurb: "Files and folders", category: "Storage", icon: "dropbox", domain: "dropbox.com" },
  { slug: "box", name: "Box", blurb: "Files and collaboration", category: "Storage", icon: "box", domain: "box.com" },

  { slug: "x", name: "X", blurb: "Posts and timeline", category: "Social", icon: "x", domain: "x.com" },
  { slug: "reddit", name: "Reddit", blurb: "Posts and comments", category: "Social", icon: "reddit", domain: "reddit.com" },
  { slug: "youtube", name: "YouTube", blurb: "Videos and playlists", category: "Social", icon: "youtube", domain: "youtube.com" },
  { slug: "spotify", name: "Spotify", blurb: "Playlists and library", category: "Social", icon: "spotify", domain: "spotify.com" },
];

function deviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const fresh = `lantas-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_KEY, fresh);
    return fresh;
  } catch {
    return "lantas-desktop";
  }
}

export function keyPresent(): boolean {
  return Boolean(getStoredKey());
}

interface StoredComposio {
  apiKey?: string;
  personal?: boolean;
  orgId?: string;
  orgName?: string;
  projectId?: string;
  forYouUserId?: string;
}

function readStored(): StoredComposio {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as StoredComposio) : {};
  } catch {
    return {};
  }
}

function writeStored(config: StoredComposio | null) {
  try {
    if (config?.apiKey) localStorage.setItem(KEY, JSON.stringify(config));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

function getStoredKey(): string {
  return readStored().apiKey?.trim() ?? "";
}

/** A personal Composio key from the Composio CLI or sign-in. */
export function isPersonalKey(apiKey: string): boolean {
  return apiKey.trim().startsWith("uak_");
}

export function keyFormatRefusal(apiKey: string): string | null {
  const hidden = [...apiKey.trim()].some((char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });
  return hidden
    ? "This Composio key contains a line break or another hidden character. Copy it again and paste it as one line."
    : null;
}

/** Each person brings their own Composio key; it stays on this Mac. */
export function setComposioKey(apiKey: string) {
  const value = apiKey.trim();
  if (!value) {
    writeStored(null);
    clearConnectionCache();
    return;
  }
  writeStored(isPersonalKey(value) ? { apiKey: value, personal: true } : { apiKey: value });
  clearConnectionCache();
}

export function getComposio(): ComposioConfig | null {
  const stored = readStored();
  const apiKey = stored.apiKey?.trim();
  if (!apiKey) return null;
  // A stable device id, not the browser profile email. The email used to be the
  // user id, so filling in a profile after connecting Gmail made the existing
  // account invisible; connections are now listed for the whole project and
  // calls use the connected account id instead. A personal key uses the
  // Composio For You user that holds the person's apps.
  const personal = isPersonalKey(apiKey);
  return {
    apiKey,
    userId: personal ? stored.forYouUserId || deviceId() : deviceId(),
    personal,
    orgId: stored.orgId,
    orgName: stored.orgName,
    projectId: stored.projectId,
    forYouUserId: stored.forYouUserId,
  };
}

export class ComposioError extends Error {}

async function rawComposio(path: string, init: RequestInit = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const response = await httpFetch(`${BASE}${path}`, {
    ...init,
    signal: controller.signal,
  }).finally(() => clearTimeout(timer));
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message ?? parsed?.message ?? detail;
    } catch {
      /* raw */
    }
    throw new ComposioError(`${response.status} · ${detail}`);
  }
  return text ? JSON.parse(text) : {};
}

function personalHeaders(key: string, orgId?: string): Record<string, string> {
  return {
    "x-user-api-key": key,
    accept: "application/json",
    ...(orgId ? { "x-org-id": orgId } : {}),
  };
}

async function listPersonalOrganizations(key: string): Promise<ComposioOrganization[]> {
  const found: ComposioOrganization[] = [];
  let cursor = "";
  for (let page = 0; page < 5; page += 1) {
    const query = cursor ? `?${new URLSearchParams({ cursor })}` : "";
    const body = await rawComposio(`/org/list${query}`, { headers: personalHeaders(key) });
    for (const org of Array.isArray(body?.organizations) ? body.organizations : []) {
      if (org?.id) found.push({ id: String(org.id), name: String(org.name ?? org.id) });
    }
    const next = body?.next_cursor ? String(body.next_cursor) : "";
    if (!next || next === cursor) break;
    cursor = next;
  }
  return found;
}

/**
 * Resolve a personal key (uak_) to its Composio For You organization, project
 * and user, as Composio's own CLI and OpenMausBot do.
 */
export async function resolvePersonalKey(key: string, orgId?: string): Promise<PersonalScope> {
  const trimmed = key.trim();
  const info = await rawComposio("/auth/session/info", { headers: personalHeaders(trimmed) });
  const organizations = await listPersonalOrganizations(trimmed);
  if (!organizations.length) {
    throw new ComposioError(
      "This personal Composio account has no organization yet. Open composio.dev once, then try again.",
    );
  }
  const sessionOrg = info?.project?.org?.id ? String(info.project.org.id) : "";
  const wanted = orgId || sessionOrg || (organizations.length === 1 ? organizations[0].id : "");
  if (!wanted) {
    throw new ComposioError(
      `This key belongs to several Composio organizations (${organizations.map((org) => org.name).join(", ")}). Use a project key (ak_…) or open composio.dev first.`,
    );
  }
  const chosen = organizations.find((org) => org.id === wanted);
  if (!chosen) throw new ComposioError("That Composio organization is not one this personal key belongs to.");
  const resolved = await rawComposio("/org/consumer/project/resolve", {
    method: "POST",
    headers: { ...personalHeaders(trimmed, chosen.id), "content-type": "application/json" },
  });
  const projectId = String(resolved?.project_nano_id ?? resolved?.project_id ?? "");
  const consumer = String(resolved?.consumer_user_id ?? "");
  if (!projectId || !consumer) throw new ComposioError("Composio did not return your For You apps for this key.");
  return { orgId: chosen.id, orgName: chosen.name, projectId, forYouUserId: consumer };
}

/** Validate and save a key: a project key (ak_) or a personal key (uak_). */
export async function saveComposioKey(apiKey: string, orgId?: string): Promise<ComposioConfig> {
  const value = apiKey.trim();
  const refusal = keyFormatRefusal(value);
  if (refusal) throw new ComposioError(refusal);
  if (!/^(ak_|uak_)/.test(value)) {
    throw new ComposioError("Composio keys start with ak_ (project) or uak_ (personal).");
  }
  if (!isPersonalKey(value)) {
    // Check a project key once with the connected-accounts endpoint, so a
    // wrong or expired key is refused now with Composio's own reason instead
    // of being saved and failing later on every call. A network error (no
    // internet) does not block saving: the key may well be right.
    try {
      await rawComposio("/connected_accounts?limit=1", {
        headers: { "x-api-key": value, accept: "application/json" },
      });
    } catch (error) {
      if (error instanceof ComposioError) {
        throw new ComposioError(`Composio refused this key: ${error.message}`);
      }
    }
    writeStored({ apiKey: value });
    clearConnectionCache();
    return getComposio()!;
  }
  const scope = await resolvePersonalKey(value, orgId);
  writeStored({ apiKey: value, personal: true, ...scope });
  clearConnectionCache();
  return getComposio()!;
}

let resolvingScope: Promise<void> | null = null;

async function ensurePersonalScope(): Promise<void> {
  const config = getComposio();
  if (!config?.personal || (config.orgId && config.projectId && config.forYouUserId)) return;
  if (!resolvingScope) {
    resolvingScope = (async () => {
      const stored = readStored();
      const scope = await resolvePersonalKey(config.apiKey, stored.orgId);
      writeStored({ ...stored, apiKey: config.apiKey, personal: true, ...scope });
      clearConnectionCache();
    })().finally(() => {
      resolvingScope = null;
    });
  }
  await resolvingScope;
}

function composioHeaders(config: ComposioConfig, json: boolean): Record<string, string> {
  const headers: Record<string, string> = config.personal
    ? { "x-user-api-key": config.apiKey }
    : { "x-api-key": config.apiKey };
  if (config.personal && config.orgId) headers["x-org-id"] = config.orgId;
  if (config.personal && config.projectId) headers["x-project-id"] = config.projectId;
  headers.accept = "application/json";
  if (json) headers["content-type"] = "application/json";
  return headers;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!getComposio()) throw new ComposioError("This build has no Composio app key.");
  if (getComposio()?.personal) await ensurePersonalScope();
  const config = getComposio();
  if (!config) throw new ComposioError("This build has no Composio app key.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const response = await httpFetch(`${BASE}${path}`, {
    ...init,
    signal: controller.signal,
    headers: {
      ...composioHeaders(config, Boolean(init.body)),
      ...(init.headers ?? {}),
    },
  }).finally(() => clearTimeout(timer));
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message ?? parsed?.message ?? detail;
    } catch {
      /* raw */
    }
    throw new ComposioError(`${response.status} · ${detail}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

function list<T>(payload: any): T[] {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.auth_configs)) return payload.auth_configs;
  return [];
}

export async function listConnections(): Promise<Connection[]> {
  const config = getComposio();
  if (!config) return [];
  if (config.personal) await ensurePersonalScope();
  const scoped = getComposio();
  // A project key belongs to one person, so every account in the project is
  // theirs. Filtering by user id used to hide connections created before a
  // profile change (or by an older build with a different id rule). A personal
  // key reads the accounts of its Composio For You user.
  const read = async (base: string): Promise<any[]> => {
    const rows: any[] = [];
    let cursor = "";
    for (let page = 0; page < 3; page += 1) {
      const data = await api<any>(cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base);
      rows.push(...list<any>(data));
      const next = String(data?.next_cursor ?? data?.nextCursor ?? data?.next_page_token ?? "");
      if (!next || next === cursor) break;
      cursor = next;
    }
    return rows;
  };
  const raw: any[] = scoped?.personal && scoped.forYouUserId
    ? await read(`/connected_accounts?limit=100&user_ids=${encodeURIComponent(scoped.forYouUserId)}`)
    : await read("/connected_accounts?limit=100");
  // Some For You users hold connections under another user id (an older
  // sign-in or the web app). If the filtered list is empty, look at the whole
  // project once so a real, active Gmail account is never reported missing.
  if (!raw.length && scoped?.personal) {
    raw.push(...(await read("/connected_accounts?limit=100")));
  }
  const seen = new Set<string>();
  return raw
    .map((item) => ({
      id: item.id,
      toolkit: item.toolkit?.slug ?? item.toolkit_slug ?? item.toolkit?.name ?? "",
      status: (item.status ?? item.connectionData?.status ?? item.state ?? "").toUpperCase(),
      userId:
        item.user_id ??
        item.userId ??
        item.connectionData?.user_id ??
        item.connectionData?.userId,
      createdAt: Number(item.created_at ?? item.createdAt ?? 0) || 0,
    }))
    .filter((item) => item.id && item.toolkit)
    .sort(
      (a, b) =>
        Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") ||
        b.createdAt - a.createdAt,
    )
    .filter((item) => {
      const key = `${item.toolkit}:${item.status}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Composio spells the same toolkit several ways (gmail, GMAIL, gmail_oauth). */
const TOOLKIT_ALIASES: Record<string, string[]> = {
  gmail: ["gmail", "gmail_oauth", "googlemail"],
  googledrive: ["googledrive", "drive"],
  googlecalendar: ["googlecalendar", "calendar"],
  googledocs: ["googledocs", "docs"],
  googlesheets: ["googlesheets", "sheets"],
  github: ["github"],
  slack: ["slack"],
  outlook: ["outlook", "microsoftoutlook"],
  x: ["x", "twitter"],
};

function normalizedToolkit(value: string): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Every normalised toolkit name that means the same app as `value`. */
export function toolkitNames(value: string): string[] {
  const key = normalizedToolkit(value);
  if (!key) return [];
  const names = new Set<string>([key]);
  for (const [canonical, aliases] of Object.entries(TOOLKIT_ALIASES)) {
    const family = [canonical, ...aliases].map(normalizedToolkit);
    if (family.some((name) => key === name || key.startsWith(name) || name.startsWith(key))) {
      for (const name of family) names.add(name);
    }
  }
  return Array.from(names);
}

function isUsableConnection(item: Connection): boolean {
  const status = String(item.status ?? "").toUpperCase();
  return !["FAILED", "REVOKED", "DELETED", "EXPIRED", "INACTIVE_ERROR"].includes(status);
}

/**
 * Finds the connected account for a Composio tool slug or toolkit name. An
 * ACTIVE account wins; a recent account in another healthy state is better
 * than refusing a send because the status word is spelled differently.
 */
export async function resolveConnection(tool: string): Promise<Connection | undefined> {
  const wanted = toolkitNames(tool);
  if (!wanted.length) return undefined;
  let items: Connection[] = [];
  try {
    items = await listConnections();
  } catch {
    return undefined;
  }
  const matches = (item: Connection) => {
    const names = toolkitNames(item.toolkit);
    return names.some((name) => wanted.includes(name));
  };
  const active = items.find((item) => String(item.status).toUpperCase() === "ACTIVE" && matches(item));
  if (active) return active;
  return items.find((item) => isUsableConnection(item) && matches(item));
}

/** Short action names an integrations call may use instead of a full slug. */
const INTEGRATION_ACTIONS: Record<string, Record<string, string>> = {
  gmail: {
    send: "GMAIL_SEND_EMAIL",
    send_email: "GMAIL_SEND_EMAIL",
    send_message: "GMAIL_SEND_EMAIL",
    email: "GMAIL_SEND_EMAIL",
    reply: "GMAIL_REPLY_TO_THREAD",
    search_email: "GMAIL_FETCH_EMAILS",
    search_emails: "GMAIL_FETCH_EMAILS",
    inbox: "GMAIL_FETCH_EMAILS",
    fetch_emails: "GMAIL_FETCH_EMAILS",
  },
  outlook: {
    send: "OUTLOOK_SEND_EMAIL",
    send_email: "OUTLOOK_SEND_EMAIL",
  },
};

/**
 * The exact Composio tool slug for an integrations call. Accepts a real slug
 * (GMAIL_SEND_EMAIL), a short name (gmail_send, or send_email with toolkit
 * gmail) or a clear action such as send_email. Returns "" when the call does
 * not name a tool yet.
 */
export function resolveIntegrationSlug(args: Record<string, unknown>): string {
  const rawSlug = String(args.slug ?? args.tool ?? "").trim();
  const toolkit =
    normalizedToolkit(String(args.toolkit ?? "")) ||
    normalizedToolkit(rawSlug.split(/[_\s]/)[0] ?? "");
  const rawAction = String(args.action ?? "").trim().toLowerCase();
  const aliases: Record<string, string> = {
    gmail_send: "GMAIL_SEND_EMAIL",
    send_email: "GMAIL_SEND_EMAIL",
    gmail_search: "GMAIL_FETCH_EMAILS",
    search_email: "GMAIL_FETCH_EMAILS",
  };
  if (rawSlug) {
    const direct = rawSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const short = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const table = INTEGRATION_ACTIONS[toolkit] ?? {};
    const known = table[short] ?? aliases[short];
    if (known) return known;
    return direct.includes("_") ? direct : "";
  }
  const fromAction = aliases[rawAction] ?? INTEGRATION_ACTIONS[toolkit]?.[rawAction];
  return fromAction ?? "";
}

function readAuthCache(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(AUTH_CACHE) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function forgetAuthConfig(app: string) {
  try {
    const map = readAuthCache();
    delete map[app];
    localStorage.setItem(AUTH_CACHE, JSON.stringify(map));
  } catch {
    /* storage unavailable */
  }
}

function cacheAuthConfig(app: string, id: string) {
  try {
    localStorage.setItem(AUTH_CACHE, JSON.stringify({ ...readAuthCache(), [app]: id }));
  } catch {
    /* storage unavailable */
  }
}

/**
 * Finds the project's auth config for a toolkit, creating a Composio-managed one
 * on first use. Nothing for the user to configure in the dashboard.
 */
async function authConfigId(app: string): Promise<string> {
  const cached = readAuthCache()[app];
  if (cached) return cached;

  const data = await api<any>(`/auth_configs?toolkit_slug=${encodeURIComponent(app)}&limit=20`);
  const found = list<any>(data).find((item) => item.id);
  if (found) {
    cacheAuthConfig(app, found.id);
    return found.id;
  }

  const created = await api<any>("/auth_configs", {
    method: "POST",
    body: JSON.stringify({
      toolkit: { slug: app },
      auth_config: { type: "use_composio_managed_auth", name: app },
    }),
  });
  const id = created?.auth_config?.id ?? created?.id;
  if (!id) {
    throw new ComposioError(
      `Composio could not create an auth config for ${app}. Add it once in the Composio dashboard and retry.`,
    );
  }
  cacheAuthConfig(app, id);
  return id;
}

function readRouterSession(): { key: string; id: string } | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROUTER_KEY) ?? "null");
    return parsed?.id && parsed?.key ? (parsed as { key: string; id: string }) : null;
  } catch {
    return null;
  }
}

function writeRouterSession(value: { key: string; id: string } | null) {
  try {
    if (value) localStorage.setItem(ROUTER_KEY, JSON.stringify(value));
    else localStorage.removeItem(ROUTER_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * A personal key (uak_) connects apps through a Composio tool-router session,
 * like OpenMausBot: the session is made for the person's For You user and its
 * link route returns the OAuth URL for one toolkit.
 */
async function personalConnect(app: string, callback?: string): Promise<string> {
  const config = getComposio();
  if (!config) throw new ComposioError("This build has no Composio app key.");
  await ensurePersonalScope();
  const scoped = getComposio()!;
  const cached = readRouterSession();
  const create = async (): Promise<string> => {
    const created = await api<any>("/tool_router/session", {
      method: "POST",
      body: JSON.stringify({
        user_id: scoped.forYouUserId || scoped.userId,
        manage_connections: { enable: true, enable_wait_for_connections: true, enable_connection_removal: false },
      }),
    });
    const id = String(created?.session_id ?? created?.id ?? "");
    if (!id) throw new ComposioError("Composio did not create a tool session for your apps.");
    writeRouterSession({ key: scoped.apiKey, id });
    return id;
  };
  const link = async (id: string): Promise<string> => {
    const linked = await api<any>(`/tool_router/session/${encodeURIComponent(id)}/link`, {
      method: "POST",
      body: JSON.stringify({ toolkit: app, ...(callback ? { callback_url: callback } : {}) }),
    });
    const url = linked?.redirect_url ?? linked?.redirectUrl;
    if (!url) throw new ComposioError("Composio did not return a redirect URL for this app.");
    return url;
  };
  if (cached && cached.key === scoped.apiKey) {
    try {
      return await link(cached.id);
    } catch {
      writeRouterSession(null);
    }
  }
  return link(await create());
}

/** Starts hosted OAuth and returns the URL the user finishes in a browser. */
export async function connectToolkit(app: string): Promise<string> {
  const config = getComposio();
  if (!config) throw new ComposioError("This build has no Composio app key.");
  // tauri:// and localhost origins are not valid OAuth callbacks; Composio then
  // shows its own success page and the app picks the account up by polling.
  const here = window.location.href;
  const callback = /^https?:/i.test(here) ? here : undefined;
  if (config.personal) return personalConnect(app, callback);

  const withAuthConfig = async (authConfig: string): Promise<string> => {
    let linkError = "";
    try {
      const link = await api<any>("/connected_accounts/link", {
        method: "POST",
        body: JSON.stringify({
          auth_config_id: authConfig,
          user_id: config.userId,
          ...(callback ? { callback_url: callback } : {}),
        }),
      });
      const linkUrl = link?.redirect_url ?? link?.redirectUrl;
      if (linkUrl) return linkUrl;
      linkError = "Composio returned no redirect URL for the connect link.";
    } catch (error) {
      // Keep the reason: a deprecated or rejected endpoint must not turn into a
      // silent second call with a stranger error message.
      linkError = error instanceof Error ? error.message : String(error);
    }

    try {
      const created = await api<any>("/connected_accounts", {
        method: "POST",
        body: JSON.stringify({
          auth_config: { id: authConfig },
          connection: { user_id: config.userId, ...(callback ? { callback_url: callback } : {}) },
        }),
      });
      const url =
        created?.redirect_url ?? created?.redirectUrl ?? created?.connectionData?.redirectUrl;
      if (url) return url;
      throw new ComposioError(linkError || "Composio did not return a redirect URL for this app.");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ComposioError(
        linkError && !message.includes(linkError) ? `${message} · connect link: ${linkError}` : message,
      );
    }
  };

  const tryAuthConfig = async (): Promise<string> => {
    const cached = readAuthCache()[app];
    if (cached) {
      try {
        return await withAuthConfig(cached);
      } catch {
        // A saved auth config can belong to an older project or have been
        // deleted in Composio. Make a current one and try once more.
        forgetAuthConfig(app);
      }
    }
    return withAuthConfig(await authConfigId(app));
  };
  try {
    return await tryAuthConfig();
  } catch (first) {
    const firstError = first instanceof Error ? first.message : String(first);
    // The project may not allow a managed auth config for this app. A tool
    // router session still returns a hosted OAuth link for the same toolkit,
    // so try that once before giving up and report both reasons.
    try {
      return await personalConnect(app, callback);
    } catch (second) {
      const message = second instanceof Error ? second.message : String(second);
      throw new ComposioError(message === firstError ? message : `${message} · auth config: ${firstError}`);
    }
  }
}

export async function revokeConnection(id: string): Promise<void> {
  clearConnectionCache();
  await api(`/connected_accounts/${encodeURIComponent(id)}/revoke`, { method: "POST" });
}

export async function executeTool(
  slug: string,
  args: Record<string, unknown>,
  accountId?: string,
): Promise<unknown> {
  const initial = getComposio();
  if (!initial) throw new ComposioError("This build has no Composio app key.");
  if (initial.personal) await ensurePersonalScope();
  const config = getComposio() ?? initial;

  // Prefer the connected account itself and its own user id. Both may predate
  // this install, and an account made under the browser profile email used to
  // become invisible after that profile changed.
  let account: Connection | undefined;
  if (!accountId) {
    try {
      account = await resolveConnection(slug);
    } catch {
      /* fall back to the project user id */
    }
  }
  const connection = accountId ?? account?.id;
  const userId = account?.userId || config.userId;

  const run = async (connected?: string) => {
    const data = await api<any>(`/tools/execute/${encodeURIComponent(slug)}`, {
      method: "POST",
      body: JSON.stringify({
        user_id: userId,
        ...(connected ? { connected_account_id: connected } : {}),
        arguments: args,
        version: "latest",
      }),
    });
    if (data?.successful === false && data?.error) throw new ComposioError(String(data.error));
    return data?.data ?? data;
  };
  try {
    return await run(connection);
  } catch (error) {
    // A saved account id can point at a revoked or migrated account. Only a
    // plain rejection falls back to the user id; a timeout or a 5xx does not,
    // so a send can never run twice.
    const message = error instanceof Error ? error.message : String(error);
    const rejected = connection && /^40[04]\b/.test(message);
    if (!rejected) throw error;
    return await run(undefined);
  }
}

export interface InboxItem {
  id: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
  threadId: string;
  labels: string[];
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

/** Gmail tool payloads differ by toolkit version; accept every known shape. */
function header(item: any, name: string): string {
  const headers = item?.payload?.headers ?? item?.headers ?? item?.messagePayload?.headers;
  if (Array.isArray(headers)) {
    const hit = headers.find(
      (entry: any) => String(entry?.name ?? entry?.key ?? "").toLowerCase() === name.toLowerCase(),
    );
    if (hit) return String(hit.value ?? "");
  }
  return "";
}

function findMessageArray(data: any, depth = 0): any[] {
  if (depth > 5 || data == null) return [];
  if (Array.isArray(data)) {
    // A bare array of strings is a label list, not messages.
    return data.some((item) => item && typeof item === "object") ? data : [];
  }
  if (typeof data !== "object") return [];
  for (const key of ["messages", "emails", "items", "data", "results", "response_data"]) {
    const found = data[key];
    if (Array.isArray(found) && found.some((item: any) => item && typeof item === "object")) {
      return found;
    }
  }
  for (const value of Object.values(data)) {
    const nested = findMessageArray(value, depth + 1);
    if (nested.length) return nested;
  }
  return [];
}

function cursorOf(data: any): string | null {
  if (!data || typeof data !== "object") return null;
  const direct =
    data.nextPageToken ??
    data.next_page_token ??
    data.nextCursor ??
    data.next_cursor ??
    data.pageToken ??
    data.page_token;
  if (typeof direct === "string" && direct) return direct;
  const messages = findMessageArray(data);
  if (messages.length) {
    const last = messages[messages.length - 1];
    const token = last?.nextPageToken ?? last?.next_page_token;
    if (typeof token === "string" && token) return token;
  }
  return null;
}

function normalizeMessage(item: any, index: number): InboxItem {
  const labels = Array.isArray(item?.labelIds)
    ? item.labelIds
    : Array.isArray(item?.label_ids)
      ? item.label_ids
      : Array.isArray(item?.labels)
        ? item.labels
        : [];
  const body =
    item?.messageText ??
    item?.body ??
    item?.text ??
    item?.payload?.body?.data ??
    item?.snippet ??
    item?.messageSnippet ??
    item?.preview ??
    "";
  return {
    id: String(item?.messageId ?? item?.id ?? item?.message_id ?? `mail_${index}`),
    subject:
      item?.subject ||
      item?.messageSubject ||
      header(item, "Subject") ||
      "(no subject)",
    from:
      item?.sender ||
      item?.from ||
      item?.messageSender ||
      header(item, "From") ||
      "",
    snippet: String(body).replace(/\s+/g, " ").trim().slice(0, 320),
    date: String(
      item?.messageTimestamp ||
        item?.date ||
        item?.internalDate ||
        header(item, "Date") ||
        "",
    ),
    threadId: String(item?.threadId ?? item?.thread_id ?? ""),
    labels: labels.map((label: unknown) => String(label)),
  };
}

/**
 * One page of mail. `max_results` is the page size; the caller pages with the
 * returned cursor. Composio's Gmail tool caps a single response, so a large
 * request is satisfied by following cursors rather than by trusting one call.
 */
export async function fetchInboxPage(options: {
  limit?: number;
  cursor?: string | null;
  query?: string;
} = {}): Promise<InboxPage> {
  const limit = Math.min(Math.max(1, options.limit ?? 25), 100);
  const query = options.query?.trim() || "is:unread";
  const args: Record<string, unknown> = {
    max_results: limit,
    query,
  };
  if (options.cursor) args.page_token = options.cursor;

  const data: any = await executeTool("GMAIL_FETCH_EMAILS", args);
  const messages = findMessageArray(data);
  return {
    items: messages.slice(0, limit).map(normalizeMessage),
    nextCursor: cursorOf(data),
  };
}

/**
 * Reads up to `limit` messages, following the page cursor. A large inbox read
 * is several round trips, capped so one prompt cannot hang on a slow upstream.
 */
export async function fetchInbox(
  limit = 25,
  query = "is:unread",
): Promise<InboxItem[]> {
  const wanted = Math.min(Math.max(1, limit), 500);
  const items: InboxItem[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;

  for (let page = 0; page < 10 && items.length < wanted; page += 1) {
    const result = await fetchInboxPage({
      limit: Math.min(100, wanted - items.length),
      cursor,
      query,
    });
    for (const item of result.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= wanted) break;
    }
    if (!result.nextCursor || result.items.length === 0) break;
    cursor = result.nextCursor;
  }

  return items.slice(0, wanted);
}

/**
 * Turn what a person actually says into a Gmail query.
 *
 * "Do I have an email from Dana Lee?" used to become the search `dana lee`,
 * or worse `from Dana Lee` with a space, and Gmail found nothing while the
 * mail was sitting in the inbox. A bare name becomes a quoted sender/recipient
 * search, an address becomes from/to, and anything that already uses Gmail
 * operators is passed through untouched.
 */
export function gmailQuery(raw: string): string {
  const clean = String(raw ?? "")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ");
  if (!clean) return "is:unread";

  const operator = /(^|\s)(from|to|cc|bcc|subject|in|is|has|after|before|newer_than|older_than|filename|label|category|list|deliveredto):/i;
  if (operator.test(clean)) return clean;

  const saysFrom = /\b(?:from|by|sent by|written by)\s+(.+)$/i.exec(clean);
  const subject = (saysFrom ? saysFrom[1] : clean).trim();

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject)) {
    return `from:${subject} OR to:${subject}`;
  }
  // A name keeps its quotes so the words stay together; Gmail otherwise ANDs
  // them across the whole message and misses "Dana Lee" written as a pair.
  if (/^[\p{L}.'’-]+(?:\s+[\p{L}.'’-]+){1,3}$/u.test(subject)) {
    return `from:"${subject}" OR to:"${subject}" OR "${subject}"`;
  }
  return subject;
}

/** Gmail search with the same pagination contract. */
export async function searchEmails(query: string, limit = 25): Promise<InboxItem[]> {
  const clean = query.trim();
  if (!clean) return fetchInbox(limit, "is:unread");
  return fetchInbox(limit, clean);
}

export interface ComposioTool {
  slug: string;
  name: string;
  description: string;
  toolkit: string;
}

/** Tools a connected app exposes, so the agent can discover instead of guess. */
export async function listToolkitTools(toolkit: string): Promise<ComposioTool[]> {
  const data = await api<any>(
    `/tools?toolkit_slug=${encodeURIComponent(toolkit)}&limit=200&toolkit_versions=latest`,
  );
  return list<any>(data)
    .map((tool) => ({
      slug: String(tool.slug ?? tool.name ?? ""),
      name: String(tool.name ?? tool.slug ?? ""),
      description: String(tool.description ?? "").replace(/\s+/g, " ").slice(0, 240),
      toolkit: String(tool.toolkit?.slug ?? tool.toolkit_slug ?? toolkit),
    }))
    .filter((tool) => tool.slug);
}

/** Connected toolkits, cached briefly so a turn does not re-list on every step. */
let connectionsCache: { at: number; items: Connection[] } | null = null;

export async function activeToolkits(): Promise<string[]> {
  if (connectionsCache && Date.now() - connectionsCache.at < 30_000) {
    return connectionsCache.items
      .filter((item) => item.status === "ACTIVE")
      .map((item) => item.toolkit);
  }
  const items = await listConnections();
  connectionsCache = { at: Date.now(), items };
  return items.filter((item) => item.status === "ACTIVE").map((item) => item.toolkit);
}

export function clearConnectionCache() {
  connectionsCache = null;
}

function base64url(bytes: Uint8Array): string {
  let raw = "";
  bytes.forEach((byte) => {
    raw += String.fromCharCode(byte);
  });
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Sign in with Composio, copied from OpenMausBot's composio-sign-in.ts and the
 * Composio CLI: create a browser session bound to a PKCE secret, let the person
 * approve it at dashboard.composio.dev, then poll for their personal key (uak_).
 * The key is resolved and saved only after it arrives.
 */
export async function signInWithComposio(
  onUrl?: (url: string) => void,
  signal?: AbortSignal,
): Promise<ComposioConfig> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new ComposioError("Composio sign-in needs a secure window.");
  }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64url(new Uint8Array(digest));
  const created = await rawComposio("/cli/create-session", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      scope: "user",
      source: "Lantas",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
  });
  const id = String(created?.id ?? "");
  if (!id) throw new ComposioError("Composio did not start a sign-in session.");
  const url = `https://dashboard.composio.dev/?${new URLSearchParams({ cliKey: id })}`;
  onUrl?.(url);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new ComposioError("Composio sign-in was cancelled.");
    await new Promise((resolve) => setTimeout(resolve, 5000));
    let response: Response;
    try {
      response = await httpFetch(`${BASE}/cli/get-session?${new URLSearchParams({ id })}`, {
        headers: { "x-cli-session-secret": verifier, accept: "application/json" },
      });
    } catch {
      continue;
    }
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500) {
        throw new ComposioError(`Composio sign-in was refused (${response.status}). Try again.`);
      }
      continue;
    }
    const body = await response.json().catch(() => null);
    if (String(body?.status ?? "") !== "linked") continue;
    const key = String(body?.api_key ?? "").trim();
    if (!key.startsWith("uak_")) {
      throw new ComposioError("Composio linked the sign-in but sent no personal key.");
    }
    return saveComposioKey(key);
  }
  throw new ComposioError("Composio sign-in timed out. Try again.");
}
