/**
 * App changes the assistant may make through the `settings` tool.
 *
 * One shared handler for both chat and the notch, so "delete the chat about
 * the trip", "rename this chat", "add this MCP server" and "turn File access
 * off" work everywhere the model can call tools. The host supplies the store
 * actions; this file owns the matching, validation and reply wording.
 */
import type { AppState, McpServer, Project, Session, Settings } from "./types";
import { uid } from "./util";

export interface AppControlOutcome {
  ok: boolean;
  summary: string;
  content: string;
  /** Set when a new project was created, so the running turn can switch to it. */
  projectRoot?: string;
}

export type AppControlState = Pick<
  AppState,
  "sessions" | "projects" | "settings" | "mcpServers" | "activeId"
>;

export interface AppControlHost {
  state: () => AppControlState;
  deleteSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  selectSession: (id: string) => void;
  removeProject: (root: string) => void;
  addProject: (name: string, root: string) => Project;
  updateSession: (id: string, updater: (session: Session) => Session) => void;
  setSettings: (patch: Partial<Settings>) => void;
  addMcp: (server: McpServer) => void;
  updateMcp: (id: string, patch: Partial<McpServer>) => void;
  deleteMcp: (id: string) => void;
  /** Create a new empty chat and make it active. Returns its id. */
  newChat?: (title?: string) => string | null;
  createProjectFolder?: (name: string, parent?: string) => Promise<string>;
  projectOpened?: (root: string, name: string) => Promise<void> | void;
  openSettings?: (tab: string) => void;
  /** The chat running the current turn. It cannot delete itself. */
  currentSessionId?: string | null;
}

export type AppControlFn = (
  action: string,
  params: Record<string, unknown>,
  currentSessionId?: string | null,
) => Promise<AppControlOutcome>;

const PERMISSION_KEYS: Record<string, keyof Settings> = {
  files: "fileAccess",
  file: "fileAccess",
  fileaccess: "fileAccess",
  "file access": "fileAccess",
  read_files: "fileAccess",
  edit_files: "fileAccess",
  terminal: "terminalAccess",
  terminalaccess: "terminalAccess",
  "terminal access": "terminalAccess",
  commands: "terminalAccess",
  shell: "terminalAccess",
  screen: "screenAccess",
  screenaccess: "screenAccess",
  "screen access": "screenAccess",
  screen_recording: "screenAccess",
  control: "computerControl",
  computer: "computerControl",
  computercontrol: "computerControl",
  "computer control": "computerControl",
  computer_use: "computerControl",
  mouse: "computerControl",
  keyboard: "computerControl",
};

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function nameOf(root: string): string {
  return root.replace(/\/+$/, "").split("/").pop() || root;
}

function cleanRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .map(([key, entry]) => [key.trim(), String(entry ?? "")] as const)
    .filter(([key]) => Boolean(key));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Finds a chat by exact id, exact title (any case), or part of the title. */
export function matchChat(sessions: Session[], asked: string): Session | null {
  const query = asked.trim();
  if (!query) return null;
  const lower = query.toLowerCase().replace(/^["“']|["”']$/g, "");
  const hits = sessions.filter((session) => {
    if (session.id === query) return true;
    const title = session.title.trim().toLowerCase();
    return title === lower || title.includes(lower);
  });
  // An exact title beats a partial match, and the newest chat wins a tie.
  const exact = hits.filter(
    (session) =>
      session.id === query || session.title.trim().toLowerCase() === lower,
  );
  return (exact[0] ?? hits[0]) ?? null;
}

function matchMcp(servers: McpServer[], asked: string): McpServer | null {
  const query = asked.trim().toLowerCase();
  if (!query) return null;
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (
    servers.find((server) => server.id.toLowerCase() === query) ??
    servers.find((server) => server.name.toLowerCase() === query) ??
    servers.find((server) => slug(server.name) === slug(query)) ??
    servers.find((server) => server.name.toLowerCase().includes(query)) ??
    null
  );
}

export function createAppControl(host: AppControlHost): AppControlFn {
  return async (rawAction, params, currentSessionId) => {
    const action = rawAction.toLowerCase().replace(/[\s-]+/g, "_");
    const protectedId = currentSessionId ?? host.currentSessionId ?? null;
    const live = host.state();
    const sessions = live.sessions ?? [];
    const projects = live.projects ?? [];
    const serverList = live.mcpServers ?? [];
    const asked = clean(
      params.name ??
        params.title ??
        params.chat ??
        params.project ??
        params.server ??
        params.query ??
        params.id ??
        params.old ??
        params.from ??
        params.root,
    );
    const lower = asked.toLowerCase();
    const projectRoots = Array.from(
      new Set([
        ...projects.map((project) => project.root),
        ...sessions
          .map((session) => session.project)
          .filter((root): root is string => Boolean(root)),
      ]),
    );
    const findProject = (query: string) => {
      const q = query.toLowerCase().replace(/^~?\//, "");
      return (
        projectRoots.find((root) => root.toLowerCase() === query.toLowerCase()) ??
        projectRoots.find((root) => root.toLowerCase() === q) ??
        projectRoots.find((root) => nameOf(root).toLowerCase() === q) ??
        projectRoots.find(
          (root) =>
            nameOf(root).toLowerCase().includes(q) || root.toLowerCase().includes(q),
        ) ??
        null
      );
    };
    const fail = (summary: string, content: string): AppControlOutcome => ({
      ok: false,
      summary,
      content,
    });
    const done = (summary: string, content: string): AppControlOutcome => ({
      ok: true,
      summary,
      content,
    });

    /* ── chats ────────────────────────────────────────────────────────── */

    if (action === "list_chats" || action === "list_sessions") {
      const rows = sessions.slice(0, 60).map((session, index) => {
        const flags = [
          session.id === protectedId || session.id === live.activeId
            ? session.id === protectedId
              ? "this chat"
              : "open now"
            : "",
          session.project ? `project ${nameOf(session.project)}` : "",
        ].filter(Boolean);
        return `${index + 1}. ${session.title}${flags.length ? ` (${flags.join(", ")})` : ""} · id ${session.id}`;
      });
      return done(
        `Chats · ${sessions.length}`,
        rows.join("\n") || "No chats yet.",
      );
    }

    if (action === "delete_chat" || action === "remove_chat") {
      const everything = params.all === true || ["all", "*", "everything"].includes(lower);
      if (everything) {
        return deleteAll();
      }
      if (!asked) {
        return fail(
          "Chat name needed",
          'Give the chat title or id: settings {"action":"delete_chat","name":"…"}.',
        );
      }
      const hit = matchChat(sessions, asked);
      if (!hit) {
        return fail(
          "Chat not found",
          `No chat matches “${asked}”. Chats: ${sessions
            .slice(0, 30)
            .map((session) => session.title)
            .join(", ") || "none"}. Nothing was removed.`,
        );
      }
      if (protectedId && hit.id === protectedId) {
        return fail(
          "That is this chat",
          "This chat is running the turn, so it cannot delete itself. Delete it from the sidebar after the turn, or delete the other chats.",
        );
      }
      host.deleteSession(hit.id);
      return done(`Deleted chat ${hit.title}`, `Deleted the chat “${hit.title}”.`);
    }

    if (
      action === "delete_all_chats" ||
      action === "delete_all_sessions" ||
      action === "clear_chats"
    ) {
      return deleteAll();
    }

    function deleteAll(): AppControlOutcome {
      const others = sessions.filter((session) => session.id !== protectedId);
      if (!others.length) {
        return done(
          "No other chats",
          protectedId
            ? "There are no other chats to delete. This chat is kept because it is running the turn."
            : "There are no chats to delete.",
        );
      }
      others.forEach((session) => host.deleteSession(session.id));
      return done(
        `Deleted ${others.length} chats`,
        `Deleted ${others.length} chat${others.length === 1 ? "" : "s"}${
          protectedId
            ? ". This chat is kept because it is running the turn; delete it from the sidebar when you want it gone too."
            : "."
        }`,
      );
    }

    if (
      action === "rename_chat" ||
      action === "rename_session" ||
      action === "retitle_chat"
    ) {
      const newTitle = clean(
        params.newTitle ??
          params.new_title ??
          params.newName ??
          params.new_name ??
          params.newTitle2 ??
          params.to ??
          params.renameTo ??
          params.rename_to ??
          params.new ??
          (params.title !== undefined && asked !== clean(params.title) ? params.title : ""),
      );
      if (!asked) {
        return fail(
          "Chat name needed",
          'Say which chat and the new title: settings {"action":"rename_chat","name":"Old title","to":"New title"}.',
        );
      }
      if (!newTitle) {
        return fail(
          "New title needed",
          'Give the new title: settings {"action":"rename_chat","name":"Old title","to":"New title"}.',
        );
      }
      const hit = matchChat(sessions, asked);
      if (!hit) {
        return fail(
          "Chat not found",
          `No chat matches “${asked}”. Chats: ${sessions
            .slice(0, 30)
            .map((session) => session.title)
            .join(", ") || "none"}.`,
        );
      }
      host.renameSession(hit.id, newTitle);
      return done(`Renamed chat to ${newTitle}`, `Renamed “${hit.title}” to “${newTitle}”.`);
    }

    if (
      action === "select_chat" ||
      action === "open_chat" ||
      action === "switch_chat" ||
      action === "show_chat"
    ) {
      if (!asked) {
        return fail("Chat name needed", 'Say which chat: settings {"action":"open_chat","name":"…"}.');
      }
      const hit = matchChat(sessions, asked);
      if (!hit) {
        return fail(
          "Chat not found",
          `No chat matches “${asked}”. Chats: ${sessions
            .slice(0, 30)
            .map((session) => session.title)
            .join(", ") || "none"}.`,
        );
      }
      host.selectSession(hit.id);
      return done(`Opened chat ${hit.title}`, `Opened the chat “${hit.title}” in Lantas.`);
    }

    if (action === "new_chat" || action === "new_session" || action === "create_chat") {
      if (!host.newChat) {
        return fail("New chat unavailable", "A new chat can only be started from the desktop app.");
      }
      const title = clean(params.title) || clean(params.name) || undefined;
      const id = host.newChat(title);
      if (!id) return fail("Could not start a chat", "Lantas did not create a new chat.");
      return done("New chat", `Started a new chat${title ? ` “${title}”` : ""} and selected it.`);
    }

    /* ── projects ─────────────────────────────────────────────────────── */

    if (action === "list_projects") {
      return done(
        `Projects · ${projectRoots.length}`,
        projectRoots.length
          ? projectRoots.map((root) => `${nameOf(root)} — ${root}`).join("\n")
          : 'No projects yet. Use settings {"action":"new_project","name":"My app"} to make one.',
      );
    }

    if (action === "delete_project" || action === "remove_project") {
      if (!asked) {
        return fail(
          "Project name needed",
          'Give the project name: settings {"action":"delete_project","name":"Bob"}.',
        );
      }
      const root = findProject(asked);
      if (!root) {
        return fail(
          "Project not found",
          `No project matches “${asked}”. Projects: ${projectRoots.map(nameOf).join(", ") || "none"}. Nothing was removed.`,
        );
      }
      host.removeProject(root);
      return done(
        `Removed project ${nameOf(root)}`,
        `Removed the project “${nameOf(root)}” from Lantas. Its conversations moved back to Chats, and the folder ${root} is still on disk.`,
      );
    }

    if (action === "new_project" || action === "create_project") {
      if (!asked) {
        return fail(
          "Project name needed",
          'Give the project a name: settings {"action":"new_project","name":"Bob"}.',
        );
      }
      if (!host.createProjectFolder) {
        return fail("New project unavailable", "A project folder can only be created from the desktop app.");
      }
      try {
        const parent = clean(params.parent ?? params.in ?? params.folder) || undefined;
        const root = await host.createProjectFolder(asked, parent);
        const project = host.addProject(nameOf(root), root);
        await host.projectOpened?.(root, project.name);
        return {
          ...done(
            `New project ${project.name}`,
            `Created the project folder ${root} and opened it as the workspace. Write files into it with write (for example index.html) and they are saved there.`,
          ),
          projectRoot: root,
        };
      } catch (error) {
        return fail(
          "Could not create the project",
          `${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
        );
      }
    }

    /* ── permissions ──────────────────────────────────────────────────── */

    if (
      action === "permission" ||
      action === "set_permission" ||
      action === "grant" ||
      action === "access" ||
      action === "allow"
    ) {
      const wanted = clean(params.permission ?? params.which ?? params.name ?? params.flag);
      if (/^(get|list|status|show)$/i.test(wanted) || params.list === true) {
        const s = live.settings;
        return done(
          "Permissions",
          [
            `File access: ${s.fileAccess ? "on" : "off"}`,
            `Terminal: ${s.terminalAccess ? "on" : "off"}`,
            `Screen access: ${s.screenAccess ? "on" : "off"}`,
            `Computer control: ${s.computerControl ? "on" : "off"}`,
          ].join("\n"),
        );
      }
      const key = PERMISSION_KEYS[wanted.toLowerCase()];
      if (!key) {
        return fail(
          "Unknown permission",
          'permission must be files, terminal, screen or control. Example: settings {"action":"permission","permission":"terminal","value":true}.',
        );
      }
      const rawValue = params.value ?? params.enabled ?? params.on ?? params.allow;
      const value =
        typeof rawValue === "boolean"
          ? rawValue
          : typeof rawValue === "string"
            ? !/^(false|off|no|0|disable|disabled)$/i.test(rawValue.trim())
            : true;
      host.setSettings({ [key]: value } as Partial<Settings>);
      return done(
        `${String(key)} · ${value ? "on" : "off"}`,
        `${String(key)} is now ${value ? "on" : "off"}. It applied immediately.`,
      );
    }

    /* ── MCP servers ──────────────────────────────────────────────────── */

    if (action === "list_mcp" || action === "list_mcp_servers" || action === "mcp_servers") {
      if (!serverList.length) {
        return done(
          "No MCP servers",
          'No MCP servers are connected. Add one with settings {"action":"add_mcp","name":"GitHub","url":"https://…"}.',
        );
      }
      return done(
        `MCP servers · ${serverList.length}`,
        serverList
          .map(
            (server) =>
              `- ${server.name} [${server.enabled ? "on" : "off"}] (${server.transport}, ${server.status}) ${server.url ?? server.command ?? ""}`,
          )
          .join("\n"),
      );
    }

    if (
      action === "add_mcp" ||
      action === "connect_mcp" ||
      action === "add_mcp_server" ||
      action === "create_mcp"
    ) {
      const name = clean(params.name ?? params.title ?? params.server);
      const url = clean(params.url ?? params.endpoint ?? params.address);
      const command = clean(params.command ?? params.cmd ?? params.run);
      if (!name) {
        return fail(
          "MCP server name needed",
          'Give a name and a URL or command: settings {"action":"add_mcp","name":"GitHub","url":"https://…"}.',
        );
      }
      if (serverList.some((server) => server.name.toLowerCase() === name.toLowerCase())) {
        return fail(
          "MCP server already exists",
          `A server named “${name}” is already in the list. Remove it first or use another name.`,
        );
      }
      const transportRaw = clean(params.transport ?? params.type).toLowerCase();
      const transport: McpServer["transport"] =
        transportRaw === "stdio" || transportRaw === "local" || (!url && command)
          ? "stdio"
          : "http";
      if (transport === "http") {
        if (!/^https?:\/\//i.test(url)) {
          return fail(
            "A URL is needed",
            'A remote MCP server needs an http or https URL, for example settings {"action":"add_mcp","name":"GitHub","url":"https://api.githubcopilot.com/mcp/"}.',
          );
        }
      } else if (!command) {
        return fail(
          "A command is needed",
          'A local MCP server needs the command that starts it, for example settings {"action":"add_mcp","name":"Filesystem","command":"npx -y @modelcontextprotocol/server-filesystem ~/Documents"}.',
        );
      }
      const headers = cleanRecord(params.headers);
      const env = cleanRecord(params.env);
      const server: McpServer = {
        id: uid("mcp"),
        name,
        transport,
        ...(transport === "http" ? { url } : { command }),
        ...(headers ? { headers } : {}),
        ...(env ? { env } : {}),
        enabled: true,
        status: "untested",
      };
      host.addMcp(server);
      return done(
        `Added MCP server ${name}`,
        `Added the ${transport === "http" ? "remote" : "local"} MCP server “${name}” and turned it on. Its tools are available now with the mcp tool: {"action":"tools","server":"${name}"}.`,
      );
    }

    if (
      action === "remove_mcp" ||
      action === "delete_mcp" ||
      action === "remove_mcp_server" ||
      action === "delete_mcp_server" ||
      action === "disconnect_mcp"
    ) {
      if (!asked) {
        return fail(
          "MCP server name needed",
          'Say which server: settings {"action":"remove_mcp","name":"GitHub"}.',
        );
      }
      const hit = matchMcp(serverList, asked);
      if (!hit) {
        return fail(
          "MCP server not found",
          `No MCP server matches “${asked}”. Servers: ${serverList.map((server) => server.name).join(", ") || "none"}.`,
        );
      }
      host.deleteMcp(hit.id);
      return done(`Removed MCP server ${hit.name}`, `Removed the MCP server “${hit.name}”.`);
    }

    if (
      action === "toggle_mcp" ||
      action === "enable_mcp" ||
      action === "disable_mcp" ||
      action === "update_mcp"
    ) {
      if (!asked) {
        return fail(
          "MCP server name needed",
          'Say which server: settings {"action":"toggle_mcp","name":"GitHub","value":false}.',
        );
      }
      const hit = matchMcp(serverList, asked);
      if (!hit) {
        return fail(
          "MCP server not found",
          `No MCP server matches “${asked}”. Servers: ${serverList.map((server) => server.name).join(", ") || "none"}.`,
        );
      }
      const patch: Partial<McpServer> = {};
      if (action === "enable_mcp") patch.enabled = true;
      else if (action === "disable_mcp") patch.enabled = false;
      else if (params.enabled !== undefined || params.value !== undefined) {
        const raw = params.enabled ?? params.value;
        patch.enabled =
          typeof raw === "boolean"
            ? raw
            : !/^(false|off|no|0|disable|disabled)$/i.test(String(raw).trim());
      }
      const url = clean(params.url);
      if (url) {
        if (!/^https?:\/\//i.test(url)) {
          return fail("Invalid URL", "url must start with http:// or https://.");
        }
        patch.url = url;
        patch.transport = "http";
      }
      const command = clean(params.command);
      if (command) {
        patch.command = command;
        patch.transport = "stdio";
      }
      const headers = cleanRecord(params.headers);
      if (headers) patch.headers = headers;
      const env = cleanRecord(params.env);
      if (env) patch.env = env;
      if (!Object.keys(patch).length) {
        patch.enabled = !hit.enabled;
      }
      if (Object.keys(patch).some((key) => key !== "enabled")) patch.status = "untested";
      host.updateMcp(hit.id, patch);
      const state =
        patch.enabled === undefined
          ? "updated"
          : patch.enabled
            ? "turned on"
            : "turned off";
      return done(`MCP server ${hit.name} ${state}`, `The MCP server “${hit.name}” was ${state}.`);
    }

    if (action === "open") {
      const panel = clean(params.panel ?? params.value ?? "general").toLowerCase();
      const allowed = [
        "general",
        "providers",
        "models",
        "agents",
        "permissions",
        "appearance",
        "notch",
        "live",
        "voice",
        "local",
        "skills",
        "commands",
        "integrations",
        "studio",
      ];
      if (!allowed.includes(panel)) {
        return fail("Unknown settings panel", `panel must be one of ${allowed.join(", ")}.`);
      }
      host.openSettings?.(panel);
      return done(
        `Opened ${panel} settings`,
        `The ${panel} settings panel is open. Do not describe settings as changed.`,
      );
    }

    return fail(
      `Unknown app action ${rawAction}`,
      "Use delete_chat, rename_chat, open_chat, new_chat, delete_all_chats, list_chats, delete_project, new_project, list_projects, permission, list_mcp, add_mcp, remove_mcp, toggle_mcp, update_mcp or open.",
    );
  };
}
