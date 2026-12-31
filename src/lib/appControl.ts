/**
 * App changes the assistant may make through the `settings` tool.
 *
 * One shared handler for both chat and the notch, so "delete the chat about
 * the trip", "rename this chat", "add this MCP server" and "turn File access
 * off" work everywhere the model can call tools. The host supplies the store
 * actions; this file owns the matching, validation and reply wording.
 */
import type { AppState, McpServer, Project, Session, Settings, Skill } from "./types";
import { uid } from "./util";
import { httpFetch } from "./providers";
import { AUTH_LABEL, MCP_CATALOG, type CatalogEntry } from "./mcpCatalog";
import { fetchMcpMarket } from "./mcpMarket";
import { parseSkillMarkdown } from "./skills";
import { resolveMarketSkill, searchSkillsMarket, type MarketSkill } from "./skillsMarket";

export interface AppControlOutcome {
  ok: boolean;
  summary: string;
  content: string;
  /** Set when a new project was created, so the running turn can switch to it. */
  projectRoot?: string;
}

export type AppControlState = Pick<
  AppState,
  "sessions" | "projects" | "settings" | "mcpServers" | "skills" | "activeId"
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
  addSkill?: (skill: Skill) => void;
  updateSkill?: (id: string, patch: Partial<Skill>) => void;
  deleteSkill?: (id: string) => void;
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

function slugOf(value: string): string {
  return value
    .trim()
    .replace(/^\/+/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .toLowerCase();
}

/** Finds an MCP server in a catalogue: exact name or id first, then a close name. */
export function matchCatalog(list: CatalogEntry[], asked: string): CatalogEntry | null {
  const query = asked.trim().toLowerCase();
  if (!query) return null;
  const keys = (entry: CatalogEntry) => [entry.id, entry.name, entry.publisher].map(slugOf);
  const exact = list.find((entry) => keys(entry).includes(slugOf(query)));
  if (exact) return exact;
  const starts = list.find((entry) => slugOf(entry.name).startsWith(slugOf(query)));
  if (starts) return starts;
  const named = list.find(
    (entry) =>
      entry.name.toLowerCase().includes(query) ||
      entry.id.toLowerCase().includes(query) ||
      entry.description.toLowerCase().includes(query),
  );
  return named ?? null;
}

/**
 * Looks up an MCP server by name: the built-in catalogue first, then the live
 * registry, so "connect the GitHub MCP server" needs only a name.
 */
export async function lookupMcp(asked: string): Promise<CatalogEntry | null> {
  const query = asked.trim();
  if (!query) return null;
  const local = matchCatalog(MCP_CATALOG, query);
  if (local) return local;
  try {
    const page = await fetchMcpMarket({ query, limit: 20 });
    return matchCatalog(page.servers, query);
  } catch {
    return null;
  }
}

/** Turns a GitHub blob/tree link into the raw SKILL.md it points at. */
function rawSkillUrl(url: string): string | null {
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) return null;
  const github = clean.match(
    /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)(?:\/(?:blob|tree)\/([^/]+)(?:\/(.*))?)?\/?$/i,
  );
  if (!github) return clean;
  const [, owner, repo, ref = "HEAD", rest = ""] = github;
  const tail = rest.replace(/\/+$/, "");
  const path = tail && /\.md$/i.test(tail) ? `/${tail}` : tail ? `/${tail}/SKILL.md` : "/SKILL.md";
  return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}${path}`;
}

/** Builds a market skill from `owner/repo/skillId` or a skills.sh link. */
function marketRef(id: string): MarketSkill | null {
  const clean = id
    .trim()
    .replace(/^https?:\/\/(?:www\.)?skills\.sh\//i, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length < 3) return null;
  const [owner, repo, ...rest] = parts;
  const skillId = rest.join("/");
  return {
    id: `${owner}/${repo}/${skillId}`,
    source: `${owner}/${repo}`,
    skillId,
    name: skillId.split("/").pop() || skillId,
    installs: 0,
  };
}

/** Finds one skill on skills.sh by handle or search term. */
async function findMarketSkill(query: string): Promise<{ hit: MarketSkill | null; options: MarketSkill[] }> {
  const term = query.trim();
  const ref = marketRef(term);
  if (ref) return { hit: ref, options: [ref] };
  const parts = term.split("/").filter(Boolean);
  const searchFor = parts.length === 2 ? parts[1] : term;
  const options = await searchSkillsMarket(searchFor, 12);
  const wanted = term.toLowerCase();
  const wantedSlug = slugOf(parts[parts.length - 1] ?? term);
  const hit =
    options.find((item) => item.id.toLowerCase() === wanted) ??
    (parts.length === 2
      ? options.find((item) => item.source.toLowerCase() === wanted) ?? null
      : null) ??
    options.find((item) => slugOf(item.skillId) === wantedSlug) ??
    options.find((item) => slugOf(item.name) === wantedSlug) ??
    options[0] ??
    null;
  return { hit, options };
}

export function createAppControl(host: AppControlHost): AppControlFn {
  return async (rawAction, params, currentSessionId) => {
    const action = rawAction.toLowerCase().replace(/[\s-]+/g, "_");
    const protectedId = currentSessionId ?? host.currentSessionId ?? null;
    const live = host.state();
    const sessions = live.sessions ?? [];
    const projects = live.projects ?? [];
    const serverList = live.mcpServers ?? [];
    const skillList = live.skills ?? [];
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

    /* ── skills ───────────────────────────────────────────────────────── */

    const saveSkill = (input: Omit<Skill, "id">): "added" | "updated" | "blocked" => {
      const existing = skillList.find(
        (skill) => skill.name.toLowerCase() === input.name.toLowerCase(),
      );
      if (existing?.builtin) return "blocked";
      if (existing && host.updateSkill) {
        host.updateSkill(existing.id, {
          description: input.description || existing.description,
          instructions: input.instructions,
          category: input.category ?? existing.category,
          tags: input.tags ?? existing.tags,
          enabled: input.enabled,
        });
        return "updated";
      }
      if (!host.addSkill) return "blocked";
      host.addSkill({ id: uid("skill"), ...input });
      return "added";
    };

    if (action === "list_skills" || action === "skills") {
      if (!skillList.length) {
        return done(
          "No skills",
          'No skills are installed. Search and install one with settings {"action":"install_skill","query":"pdf"}, or write one with {"action":"add_skill","name":"…","instructions":"…"}.',
        );
      }
      return done(
        `Skills · ${skillList.length}`,
        skillList
          .map(
            (skill) =>
              `- /${skill.name} [${skill.enabled ? "on" : "off"}] (${skill.category ?? "general"})${skill.builtin ? " built-in" : ""} — ${skill.description}`,
          )
          .join("\n"),
      );
    }

    if (action === "search_skills" || action === "skill_market" || action === "find_skill") {
      const query = clean(params.query ?? params.q ?? params.name ?? params.search);
      if (!query) {
        return fail(
          "Skill search term needed",
          'Say what to search for: settings {"action":"search_skills","query":"pdf"}.',
        );
      }
      try {
        const rows = await searchSkillsMarket(query, 10);
        if (!rows.length) {
          return done(
            `No skills match “${query}”`,
            `skills.sh has no skill for “${query}”. Try a shorter or different word.`,
          );
        }
        return done(
          `Found ${rows.length} skills`,
          [
            ...rows.map(
              (item) =>
                `- ${item.name} — ${item.source} (${item.installs} installs) — id ${item.id}`,
            ),
            '',
            'Install one with settings {"action":"install_skill","id":"owner/repo/skill"}.',
          ].join("\n"),
        );
      } catch (error) {
        return fail(
          "Skills market did not answer",
          `skills.sh could not be reached: ${error instanceof Error ? error.message : String(error)}. Check the network and try again.`,
        );
      }
    }

    if (
      action === "install_skill" ||
      action === "skill_install" ||
      action === "download_skill" ||
      action === "add_skill_from_market"
    ) {
      if (!host.addSkill && !host.updateSkill) {
        return fail("Skills unavailable", "Skills can only be changed in the Lantas desktop app.");
      }
      const url = clean(params.url ?? params.link);
      const id = clean(params.id ?? params.skill ?? params.handle ?? params.market_id);
      const query = clean(params.query ?? params.q ?? params.name ?? id);
      try {
        let install: {
          name: string;
          description: string;
          instructions: string;
          category?: Skill["category"];
          tags?: string[];
        };
        if (url) {
          const raw = rawSkillUrl(url);
          if (!raw) {
            return fail(
              "Invalid skill link",
              "Give an http or https link to a SKILL.md file or a skills.sh skill.",
            );
          }
          const response = await httpFetch(raw, {
            method: "GET",
            headers: { accept: "text/plain, text/markdown, */*" },
          });
          if (!response.ok) {
            return fail(
              "Could not download that skill",
              `The link answered ${response.status}. Check that it points at a SKILL.md file.`,
            );
          }
          // The folder name is the skill name when the file has no `name:`
          // frontmatter: .../skills/pdf/SKILL.md becomes /pdf, not /skill.
          const pathHint = (() => {
            try {
              const parts = new URL(raw).pathname.split("/").filter(Boolean);
              const file = parts[parts.length - 1] || "SKILL.md";
              const parent = parts[parts.length - 2] || "";
              return /^skill\.md$/i.test(file) && parent ? `${parent}/SKILL.md` : file;
            } catch {
              return "SKILL.md";
            }
          })();
          const parsed = parseSkillMarkdown(pathHint, await response.text());
          if (!parsed) {
            return fail(
              "No skill in that file",
              "The file has no instructions. A SKILL.md needs a body, with optional --- frontmatter --- at the top.",
            );
          }
          install = {
            name: slugOf(clean(params.name)) || slugOf(parsed.name) || "skill",
            description: (parsed.description || `Skill from ${url}`).slice(0, 220),
            instructions: parsed.instructions,
            category: "engineering",
            tags: ["market", url],
          };
        } else {
          if (!query && !id) {
            return fail(
              "Skill name needed",
              'Say which skill to install: settings {"action":"install_skill","query":"pdf"} or {"action":"install_skill","id":"owner/repo/skill"}.',
            );
          }
          const { hit } = await findMarketSkill(query || id);
          if (!hit) {
            return fail(
              `No skill found for “${query || id}”`,
              "skills.sh returned no match. Try another word, or give a link to a SKILL.md with url.",
            );
          }
          const resolved = await resolveMarketSkill(hit);
          install = resolved.skill;
        }
        const result = saveSkill({ ...install, enabled: true, source: "custom" });
        if (result === "blocked") {
          return fail(
            "Name already used",
            `A built-in skill is already named /${install.name}. Disable it first in Settings → Skills, or install a differently named skill.`,
          );
        }
        return done(
          `${result === "updated" ? "Updated" : "Installed"} skill /${install.name}`,
          `${result === "updated" ? "Updated" : "Installed and turned on"} the skill /${install.name}: ${install.description}\nIt is saved in the user's library and ready for this and later chats.`,
        );
      } catch (error) {
        return fail(
          "Could not install that skill",
          `${error instanceof Error ? error.message : String(error)} Check the network or the name and try again.`,
        );
      }
    }

    if (
      action === "add_skill" ||
      action === "create_skill" ||
      action === "new_skill" ||
      action === "save_skill"
    ) {
      if (!host.addSkill && !host.updateSkill) {
        return fail("Skills unavailable", "Skills can only be changed in the Lantas desktop app.");
      }
      const name = slugOf(clean(params.name ?? params.skill ?? params.title));
      const instructions = clean(
        params.instructions ?? params.content ?? params.body ?? params.procedure,
      );
      if (!name) {
        return fail(
          "Skill name needed",
          'Give the skill a short name: settings {"action":"add_skill","name":"release-check","instructions":"…"}.',
        );
      }
      if (!instructions) {
        return fail("Skill instructions needed", "Write what the skill should do in instructions.");
      }
      const description = clean(params.description ?? params.summary) || instructions.slice(0, 140);
      const categoryRaw = clean(params.category).toLowerCase();
      const category = (
        ["engineering", "security", "product", "data", "writing", "design"].includes(categoryRaw)
          ? categoryRaw
          : "engineering"
      ) as Skill["category"];
      const result = saveSkill({
        name,
        description: description.slice(0, 220),
        instructions,
        enabled: params.enabled !== false,
        category,
        source: "custom",
        tags: ["custom"],
      });
      if (result === "blocked") {
        return fail("Name already used", `A built-in skill is already named /${name}. Pick another name.`);
      }
      return done(
        `${result === "updated" ? "Updated" : "Added"} skill /${name}`,
        `${result === "updated" ? "Updated" : "Added and turned on"} the custom skill /${name}. The user can edit it in Settings → Skills or type /${name} in chat.`,
      );
    }

    if (
      action === "enable_skill" ||
      action === "disable_skill" ||
      action === "toggle_skill" ||
      action === "remove_skill" ||
      action === "delete_skill" ||
      action === "uninstall_skill"
    ) {
      const rawAsked = clean(params.name ?? params.skill ?? params.id ?? params.query);
      if (!rawAsked) {
        return fail(
          "Skill name needed",
          'Say which skill: settings {"action":"disable_skill","name":"pdf"}.',
        );
      }
      const wanted = slugOf(rawAsked.replace(/^\//, ""));
      const hit =
        skillList.find((skill) => slugOf(skill.name) === wanted) ??
        skillList.find((skill) => slugOf(skill.name).includes(wanted));
      if (!hit) {
        return fail(
          "Skill not found",
          `No skill matches “${rawAsked}”. Installed: ${skillList.map((skill) => "/" + skill.name).join(", ") || "none"}.`,
        );
      }
      const remove =
        action.startsWith("remove") || action.startsWith("delete") || action.startsWith("uninstall");
      if (remove) {
        if (hit.builtin) {
          return fail(
            "Built-in skill",
            `/${hit.name} is built in and cannot be deleted. Turn it off instead with {"action":"disable_skill","name":"${hit.name}"}.`,
          );
        }
        if (!host.deleteSkill) {
          return fail("Skills unavailable", "Skills can only be changed in the Lantas desktop app.");
        }
        host.deleteSkill(hit.id);
        return done(`Removed skill /${hit.name}`, `Deleted the skill /${hit.name} from the user's library.`);
      }
      const rawValue = params.enabled ?? params.value;
      const enable =
        action === "enable_skill"
          ? true
          : action === "disable_skill"
            ? false
            : rawValue === undefined
              ? !hit.enabled
              : typeof rawValue === "boolean"
                ? rawValue
                : !/^(false|off|no|0|disable|disabled)$/i.test(String(rawValue).trim());
      if (!host.updateSkill) {
        return fail("Skills unavailable", "Skills can only be changed in the Lantas desktop app.");
      }
      host.updateSkill(hit.id, { enabled: enable });
      return done(
        `Skill /${hit.name} ${enable ? "on" : "off"}`,
        `The skill /${hit.name} is now ${enable ? "turned on and sent with every turn" : "turned off"}.`,
      );
    }

    /* ── MCP servers ──────────────────────────────────────────────────── */

    if (
      action === "search_mcp" ||
      action === "mcp_market" ||
      action === "find_mcp" ||
      action === "mcp_search"
    ) {
      const query = clean(params.query ?? params.q ?? params.name ?? params.search);
      const found: CatalogEntry[] = [];
      const seen = new Set<string>();
      const push = (entry: CatalogEntry) => {
        const key = entry.id.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        found.push(entry);
      };
      if (query) {
        const local = matchCatalog(MCP_CATALOG, query);
        if (local) push(local);
        for (const entry of MCP_CATALOG) {
          if (
            entry.name.toLowerCase().includes(query.toLowerCase()) ||
            entry.description.toLowerCase().includes(query.toLowerCase())
          ) {
            push(entry);
          }
        }
      } else {
        MCP_CATALOG.slice(0, 12).forEach(push);
      }
      try {
        const page = await fetchMcpMarket({ query, limit: 12 });
        for (const entry of page.servers) push(entry);
      } catch {
        /* The built-in catalogue still answers. */
      }
      const rows = found.slice(0, 10);
      if (!rows.length) {
        return done(
          `No MCP servers match “${query}”`,
          `Nothing in the MCP catalogue or registry matches “${query}”. Give a URL or command instead: settings {"action":"add_mcp","name":"My server","url":"https://…"}.`,
        );
      }
      return done(
        `Found ${rows.length} MCP servers`,
        [
          ...rows.map(
            (entry) =>
              `- ${entry.name} (${entry.publisher}; ${entry.transport === "stdio" ? "local command" : "remote URL"}; ${AUTH_LABEL[entry.auth]}) — ${entry.description}${entry.url ? ` — ${entry.url}` : ""}${entry.command ? ` — ${entry.command}` : ""}`,
          ),
          '',
          'Add one with settings {"action":"add_mcp","name":"<exact name>"}.',
        ].join("\n"),
      );
    }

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
      const name = clean(params.name ?? params.title ?? params.server ?? params.query);
      let url = clean(params.url ?? params.endpoint ?? params.address);
      let command = clean(params.command ?? params.cmd ?? params.run);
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
      // A name alone is enough for a catalog or registry server: look up its
      // endpoint so "connect the GitHub MCP server" just works.
      let entry: CatalogEntry | null = null;
      if (!url && !command) {
        entry = await lookupMcp(name);
        if (!entry) {
          return fail(
            "MCP server not found",
            `No catalog or registry server matches “${name}”. Give its URL or command, for example settings {"action":"add_mcp","name":"${name}","url":"https://…"} or {"action":"add_mcp","name":"${name}","command":"npx -y …"}. Search first with settings {"action":"search_mcp","query":"…"}.`,
          );
        }
        url = entry.url ?? "";
        command = entry.command ?? "";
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
        ...(entry
          ? {
              detail:
                entry.transport === "stdio"
                  ? "Local server · runs when tested or called"
                  : entry.auth === "token"
                    ? `Needs ${entry.keyName ?? "an API key"}`
                    : entry.auth === "oauth"
                      ? "Sign in on the first connection"
                      : "Not tested yet",
            }
          : {}),
      };
      host.addMcp(server);
      return done(
        `Added MCP server ${name}`,
        `Added the ${transport === "http" ? "remote" : "local"} MCP server “${name}” and turned it on. Its tools are available now with the mcp tool: {"action":"tools","server":"${name}"}.${entry && entry.auth === "token" ? ` It needs ${entry.keyName ?? "an API key"} in Settings → Integrations.` : entry && entry.auth === "oauth" ? " The user signs in on the first connection." : ""}`,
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
      "Use delete_chat, rename_chat, open_chat, new_chat, delete_all_chats, list_chats, delete_project, new_project, list_projects, permission, list_mcp, search_mcp, add_mcp, remove_mcp, toggle_mcp, update_mcp, list_skills, search_skills, install_skill, add_skill, enable_skill, disable_skill, remove_skill or open.",
    );
  };
}
