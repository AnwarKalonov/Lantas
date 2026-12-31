import { useEffect, useMemo, useRef, useState } from "react";
import { PLUGIN_CATALOG, installedPlugins, pluginSkills } from "../lib/plugins";
import { parseSkillMarkdown, parseSkillZip, type ParsedSkill } from "../lib/skills";
import {
  fetchSkillsLeaderboard,
  formatInstalls,
  resolveMarketSkill,
  searchSkillsMarket,
  type LeaderboardView,
  type MarketSkill,
} from "../lib/skillsMarket";
import { useStore } from "../lib/store";
import type { Plugin, Skill, SkillCategory } from "../lib/types";
import { cx, uid } from "../lib/util";
import { Icon } from "./Icons";

const CATEGORIES: Array<{ id: SkillCategory | "all"; label: string }> = [
  { id: "all", label: "All categories" },
  { id: "engineering", label: "Engineering" },
  { id: "security", label: "Security" },
  { id: "data", label: "Data" },
  { id: "writing", label: "Writing" },
  { id: "design", label: "Design" },
  { id: "product", label: "Product" },
];

const KNOWN_CATEGORIES = CATEGORIES.filter(
  (item) => item.id !== "all",
).map((item) => item.id as SkillCategory);

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  CATEGORIES.filter((item) => item.id !== "all").map((item) => [item.id, item.label]),
);

const SKIP_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "target",
  ".venv",
  "vendor",
]);

interface Draft {
  id: string | null;
  name: string;
  description: string;
  instructions: string;
  category: SkillCategory;
}

interface Pending {
  file: File;
  /** Path inside the dropped folder, so a folder name can name the skill. */
  path: string;
}

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  description: "",
  instructions: "",
  category: "engineering",
};

function slug(name: string) {
  return name
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9/_-]/g, "")
    .toLowerCase();
}

/** Frontmatter `category`, when it is one we know. */
function categoryOf(raw: string): SkillCategory {
  if (!raw.startsWith("---")) return "engineering";
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return "engineering";
  const meta = raw.slice(3, end);
  const match = /^category:\s*["']?([a-z-]+)/im.exec(meta);
  const value = (match?.[1] ?? "").toLowerCase();
  return (KNOWN_CATEGORIES as string[]).includes(value) ? (value as SkillCategory) : "engineering";
}

function hasFrontmatter(raw: string): boolean {
  if (!raw.startsWith("---")) return false;
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return false;
  const meta = raw.slice(3, end);
  return /^(name|description):/im.test(meta);
}

function isSkipped(path: string): boolean {
  return path
    .split("/")
    .some((segment) => SKIP_SEGMENTS.has(segment.toLowerCase()));
}

function readDirectory(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(all);
            return;
          }
          all.push(...batch);
          next();
        },
        (error) => reject(error),
      );
    next();
  });
}

/** Walk a Finder drop, keeping the folder path of each file. */
async function collectEntry(entry: FileSystemEntry, base: string, out: Pending[]): Promise<void> {
  const path = `${base}${entry.name}`;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    out.push({ file, path });
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readDirectory(reader);
    for (const child of children) await collectEntry(child, `${path}/`, out);
  }
}

export function SkillsView({ embedded = false }: { embedded?: boolean } = {}) {
  const { state, addSkill, updateSkill, deleteSkill, notify } = useStore();
  const [tab, setTab] = useState<"library" | "plugins" | "market">("library");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SkillCategory | "all">("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  /* Skills market (skills.sh). Its own query, view and paging state. */
  const [marketQuery, setMarketQuery] = useState("");
  const [marketTerm, setMarketTerm] = useState("");
  const [marketView, setMarketView] = useState<LeaderboardView>("all-time");
  const [marketItems, setMarketItems] = useState<MarketSkill[]>([]);
  const [marketPage, setMarketPage] = useState(1);
  const [marketMore, setMarketMore] = useState(false);
  const [marketTotal, setMarketTotal] = useState<number | undefined>(undefined);
  const [marketBusy, setMarketBusy] = useState<"loading" | "more" | null>(null);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [marketReload, setMarketReload] = useState(0);
  const [installingMarket, setInstallingMarket] = useState<string | null>(null);
  const [marketAdded, setMarketAdded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (tab !== "market") return;
    const timer = window.setTimeout(() => setMarketTerm(marketQuery.trim()), 380);
    return () => window.clearTimeout(timer);
  }, [marketQuery, tab]);

  useEffect(() => {
    if (tab !== "market") return;
    let alive = true;
    setMarketError(null);
    setMarketBusy("loading");
    setMarketItems([]);
    setMarketPage(1);
    setMarketTotal(undefined);
    setMarketMore(false);
    const run: Promise<{
      items: MarketSkill[];
      hasMore: boolean;
      total?: number;
      page: number;
    }> = marketTerm
      ? searchSkillsMarket(marketTerm, 50).then((items) => ({
          items,
          hasMore: false,
          total: items.length,
          page: 1,
        }))
      : fetchSkillsLeaderboard(marketView, 1).then((page) => ({
          items: page.skills,
          hasMore: page.hasMore,
          total: page.total,
          page: page.page,
        }));
    void run
      .then((result) => {
        if (!alive) return;
        setMarketItems(result.items);
        setMarketMore(result.hasMore);
        setMarketTotal(result.total);
        setMarketPage(result.page);
      })
      .catch((error) => {
        if (!alive) return;
        setMarketError(
          error instanceof Error ? error.message : "Could not reach skills.sh.",
        );
        setMarketItems([]);
      })
      .finally(() => {
        if (alive) setMarketBusy(null);
      });
    return () => {
      alive = false;
    };
  }, [tab, marketTerm, marketView, marketReload]);

  const loadMoreMarket = async () => {
    if (marketBusy || marketTerm) return;
    setMarketBusy("more");
    try {
      const page = await fetchSkillsLeaderboard(marketView, marketPage + 1);
      setMarketItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.skills.filter((item) => !seen.has(item.id))];
      });
      setMarketPage(page.page);
      setMarketMore(page.hasMore);
      setMarketTotal(page.total);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load more skills", "error");
    } finally {
      setMarketBusy(null);
    }
  };

  const inLibrary = (item: MarketSkill) =>
    Boolean(marketAdded[item.id]) ||
    state.skills.some(
      (skill) => skill.name === item.skillId || skill.name === slug(item.name),
    );

  const installFromMarket = async (item: MarketSkill) => {
    if (installingMarket) return;
    if (inLibrary(item)) {
      notify(`/${item.skillId} is already in your library`);
      return;
    }
    setInstallingMarket(item.id);
    try {
      const result = await resolveMarketSkill(item);
      const name = result.skill.name;
      if (state.skills.some((skill) => skill.name === name)) {
        setMarketAdded((prev) => ({ ...prev, [item.id]: true }));
        notify(`/${name} is already in your library`);
        return;
      }
      addSkill({ id: uid("skill"), ...result.skill });
      setMarketAdded((prev) => ({ ...prev, [item.id]: true }));
      notify(
        `/${name} added from skills.sh${
          result.files > 1 ? ` · ${result.files - 1} supporting file${
            result.files - 1 === 1 ? "" : "s"
          } listed` : ""
        }`,
      );
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Could not install this skill",
        "error",
      );
    } finally {
      setInstallingMarket(null);
    }
  };

  const installed = useMemo(() => installedPlugins(state.skills), [state.skills]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return state.skills.filter((skill) => {
      if (category !== "all" && (skill.category ?? "engineering") !== category) return false;
      if (!term) return true;
      return `${skill.name} ${skill.description} ${skill.instructions.slice(0, 400)}`
        .toLowerCase()
        .includes(term);
    });
  }, [state.skills, query, category]);

  const current = state.skills.find((skill) => skill.id === selected) ?? visible[0] ?? null;

  const plugins = useMemo(() => {
    const term = query.trim().toLowerCase();
    return PLUGIN_CATALOG.filter((plugin) => {
      if (category !== "all" && plugin.category !== category) return false;
      if (!term) return true;
      return `${plugin.name} ${plugin.description} ${plugin.skills.map((skill) => skill.name).join(" ")}`
        .toLowerCase()
        .includes(term);
    });
  }, [query, category]);

  /**
   * One path for every source: loose .md files, a folder tree and .zip
   * archives. Each parsed skill keeps the category its frontmatter asked for,
   * and a name already in the library is skipped instead of duplicated.
   */
  const importEntries = async (entries: Pending[]) => {
    if (!entries.length) return;
    setImporting(true);
    const names = new Set(state.skills.map((skill) => skill.name));
    const found: Array<{ skill: ParsedSkill; category: SkillCategory }> = [];

    for (const entry of entries) {
      const path = entry.path || entry.file.name;
      if (isSkipped(path)) continue;
      try {
        if (/\.zip$/i.test(entry.file.name)) {
          for (const skill of await parseSkillZip(entry.file)) {
            found.push({ skill, category: "engineering" });
          }
          continue;
        }
        if (!/\.md$/i.test(path)) continue;
        const raw = (await entry.file.text()).slice(0, 240_000);
        const base = path.split("/").filter(Boolean).pop() ?? path;
        // A folder full of notes should not import every README. A skill file
        // is a SKILL.md, or any markdown that declares itself in frontmatter.
        if (!/^skill\.md$/i.test(base) && !hasFrontmatter(raw)) continue;
        const skill = parseSkillMarkdown(path, raw);
        if (skill) found.push({ skill, category: categoryOf(raw) });
      } catch {
        /* One bad file must not stop the rest of the drop. */
      }
    }

    let added = 0;
    let skipped = 0;
    let firstNew: string | null = null;
    for (const item of found) {
      const name = slug(item.skill.name);
      if (!name || !item.skill.instructions.trim()) continue;
      if (names.has(name)) {
        skipped += 1;
        continue;
      }
      const id = uid("skill");
      addSkill({
        id,
        name,
        description: item.skill.description,
        instructions: item.skill.instructions,
        enabled: true,
        category: item.category,
        source: "custom",
      });
      names.add(name);
      firstNew = firstNew ?? id;
      added += 1;
    }

    setImporting(false);
    if (firstNew) {
      setTab("library");
      setDraft(null);
      setCategory("all");
      setQuery("");
      setSelected(firstNew);
    }
    if (!added && !skipped) {
      notify("No SKILL.md found in that selection", "error");
      return;
    }
    const parts = [
      added ? `${added} skill${added === 1 ? "" : "s"} added` : "",
      skipped ? `${skipped} already in the library` : "",
    ].filter(Boolean);
    notify(parts.join(", "), added ? "default" : "error");
  };

  const importFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    await importEntries(
      Array.from(list).map((file) => ({
        file,
        path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      })),
    );
  };

  const onDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const items = Array.from(event.dataTransfer.items ?? []);
    const roots = items
      .map((item) => item.webkitGetAsEntry?.() ?? null)
      .filter((entry): entry is FileSystemEntry => Boolean(entry));
    if (roots.length) {
      const out: Pending[] = [];
      for (const root of roots) await collectEntry(root, "", out);
      await importEntries(out);
      return;
    }
    await importFiles(event.dataTransfer.files);
  };

  const startCreate = () => {
    setTab("library");
    setSelected(null);
    setDraft({ ...EMPTY_DRAFT });
  };

  const saveDraft = () => {
    if (!draft) return;
    const name = slug(draft.name);
    if (!name) {
      notify("A skill needs a name", "error");
      return;
    }
    if (!draft.instructions.trim()) {
      notify("Write the instructions the agent should follow", "error");
      return;
    }
    if (draft.id) {
      updateSkill(draft.id, {
        name,
        description: draft.description.trim() || "Custom skill",
        instructions: draft.instructions.trim(),
        category: draft.category,
      });
      notify(`/${name} updated`);
      setSelected(draft.id);
    } else {
      const skill: Skill = {
        id: uid("skill"),
        name,
        description: draft.description.trim() || "Custom skill",
        instructions: draft.instructions.trim(),
        enabled: true,
        category: draft.category,
        source: "custom",
      };
      addSkill(skill);
      setSelected(skill.id);
      notify(`/${name} added`);
    }
    setDraft(null);
  };

  const startEdit = (skill: Skill) => {
    setDraft({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
      category: skill.category ?? "engineering",
    });
  };

  const install = (plugin: Plugin) => {
    let added = 0;
    pluginSkills(plugin).forEach((skill) => {
      if (state.skills.some((existing) => existing.name === skill.name)) return;
      addSkill(skill);
      added += 1;
    });
    notify(
      added
        ? `${plugin.name}: ${added} skill${added === 1 ? "" : "s"} installed`
        : `${plugin.name} is already installed`,
    );
  };

  const removePlugin = (plugin: Plugin) => {
    state.skills
      .filter((skill) => skill.pluginId === plugin.id)
      .forEach((skill) => deleteSkill(skill.id));
    notify(`${plugin.name} removed`);
  };

  const useSkill = (skill: Skill) => {
    navigator.clipboard?.writeText(`/${skill.name} `).catch(() => {});
    notify(`/${skill.name} copied — paste it in the composer with your task`);
  };

  return (
    <div className={cx("page skills-page", embedded && "is-embedded")}>
      <header className="skills-head">
        <div className="skills-head-copy">
          <h1>Skills</h1>
          <p className="skills-lede">
            Procedures the agent follows. Each one names what to read, the order to work in, and
            what to check before it answers.
          </p>
        </div>
        <div className="skills-head-actions">
          <input
            ref={fileRef}
            type="file"
            accept=".md,.zip"
            multiple
            hidden
            onChange={(event) => {
              void importFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            className="button-quiet"
            disabled={importing}
            title="Upload a SKILL.md file or a .zip of skills"
            onClick={() => fileRef.current?.click()}
          >
            <Icon name="download" size={14} />
            {importing ? "Reading" : "Upload"}
          </button>
          <button type="button" className="button-primary" onClick={startCreate}>
            <Icon name="plus" size={14} />
            New skill
          </button>
        </div>
      </header>

      <div className="skills-body">
        <div className="skills-toolbar">
          <div className="skills-tabs" role="tablist" aria-label="Skills sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "library"}
              className={cx("skills-tab", tab === "library" && "is-active")}
              onClick={() => setTab("library")}
            >
              Library
              <span className="skills-tab-count">{state.skills.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "market"}
              className={cx("skills-tab", tab === "market" && "is-active")}
              onClick={() => setTab("market")}
            >
              Market
              <span className="skills-tab-live">live</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "plugins"}
              className={cx("skills-tab", tab === "plugins" && "is-active")}
              onClick={() => setTab("plugins")}
            >
              Packs
              <span className="skills-tab-count">{PLUGIN_CATALOG.length}</span>
            </button>
          </div>

          <label className="skills-search">
            <Icon name="search" size={14} />
            <input
              value={tab === "market" ? marketQuery : query}
              onChange={(event) =>
                tab === "market"
                  ? setMarketQuery(event.target.value)
                  : setQuery(event.target.value)
              }
              placeholder={
                tab === "library"
                  ? "Search skills"
                  : tab === "plugins"
                    ? "Search packs"
                    : "Search skills.sh — try “pdf”, “react”, “docs”"
              }
              spellCheck={false}
              aria-label={
                tab === "library"
                  ? "Search skills"
                  : tab === "plugins"
                    ? "Search packs"
                    : "Search the skills.sh market"
              }
            />
          </label>

          {tab !== "market" && (
            <label className="skills-select">
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value as SkillCategory | "all")}
                aria-label="Filter by category"
              >
                {CATEGORIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" size={12} />
            </label>
          )}
        </div>

        {draft && tab === "library" && (
          <div className="skill-editor-panel">
            <div className="skill-editor-head">
              <h2>{draft.id ? "Edit skill" : "New skill"}</h2>
              <button
                type="button"
                className="icon-button"
                onClick={() => setDraft(null)}
                aria-label="Close editor"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="field-row">
              <label className="field">
                <span>Name</span>
                <input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="migration-check"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Category</span>
                <select
                  value={draft.category}
                  onChange={(event) =>
                    setDraft({ ...draft, category: event.target.value as SkillCategory })
                  }
                >
                  {CATEGORIES.filter((item) => item.id !== "all").map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Description</span>
              <input
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                placeholder="Verify a migration before it ships"
              />
            </label>
            <label className="field">
              <span>Instructions</span>
              <textarea
                rows={9}
                value={draft.instructions}
                onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
                placeholder={"Purpose: …\nProcedure: read …, then …\nCheck: …\nReport: …\nVerify: …"}
              />
            </label>
            <div className="form-actions">
              <button type="button" className="button-primary" onClick={saveDraft}>
                {draft.id ? "Save changes" : "Add skill"}
              </button>
              <button type="button" className="button-quiet" onClick={() => setDraft(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {tab === "library" ? (
          <>
            <div
              className={cx("skills-drop", dragging && "is-dragging")}
              onDragEnter={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setDragging(false);
              }}
              onDrop={(event) => void onDrop(event)}
            >
              <span className="skills-drop-icon">
                <Icon name="tray" size={16} />
              </span>
              <span className="skills-drop-copy">
                <span className="skills-drop-title">Drop a skill file or a folder</span>
                <span className="skills-drop-hint">
                  SKILL.md, a .md with frontmatter, or a .zip from GitHub. A folder keeps its
                  subfolders.
                </span>
              </span>
              <input
                ref={folderRef}
                type="file"
                hidden
                multiple
                // Chromium-only attribute: pick a whole folder as a tree.
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(event) => {
                  void importFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className="button-quiet small skills-drop-button"
                disabled={importing}
                onClick={() => folderRef.current?.click()}
              >
                <Icon name="folderPlus" size={13} />
                Choose folder
              </button>
            </div>

            <div className="skills-split">
              <div className="skills-list" role="list">
                {visible.map((skill) => (
                  <div
                    key={skill.id}
                    role="listitem"
                    tabIndex={0}
                    className={cx(
                      "skill-row",
                      skill.id === current?.id && "is-selected",
                      skill.enabled && "is-on",
                    )}
                    onClick={() => {
                      setSelected(skill.id);
                      setDraft(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelected(skill.id);
                        setDraft(null);
                      }
                    }}
                  >
                    <span className="skill-row-main">
                      <span className="skill-row-name">
                        <code>/{skill.name}</code>
                        {skill.builtin && <span className="tag">built-in</span>}
                        {skill.pluginId && <span className="tag">pack</span>}
                      </span>
                      <span className="skill-row-desc">{skill.description}</span>
                    </span>
                    <span className="skill-row-side">
                      <span
                        role="switch"
                        aria-checked={skill.enabled}
                        aria-label={`${skill.enabled ? "Disable" : "Enable"} ${skill.name}`}
                        className={cx("switch", skill.enabled && "is-on")}
                        onClick={(event) => {
                          event.stopPropagation();
                          updateSkill(skill.id, { enabled: !skill.enabled });
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          event.stopPropagation();
                          updateSkill(skill.id, { enabled: !skill.enabled });
                        }}
                        tabIndex={0}
                      >
                        <span className="switch-knob" />
                      </span>
                    </span>
                  </div>
                ))}
                {visible.length === 0 && (
                  <div className="skills-empty">
                    <p>No skill matches this view.</p>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setQuery("");
                        setCategory("all");
                      }}
                    >
                      Clear the filter
                    </button>
                  </div>
                )}
              </div>

              <div className="skill-detail">
                {current ? (
                  <>
                    <div className="skill-detail-head">
                      <div>
                        <p className="skill-detail-kicker">
                          {CATEGORY_LABEL[current.category ?? "engineering"]}
                        </p>
                        <h2>{current.name}</h2>
                        <code className="skill-detail-command">/{current.name}</code>
                      </div>
                      <span
                        role="switch"
                        aria-checked={current.enabled}
                        aria-label={`Toggle ${current.name}`}
                        className={cx("switch", current.enabled && "is-on")}
                        onClick={() => updateSkill(current.id, { enabled: !current.enabled })}
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          updateSkill(current.id, { enabled: !current.enabled });
                        }}
                      >
                        <span className="switch-knob" />
                      </span>
                    </div>

                    <p className="skill-detail-desc">{current.description}</p>

                    <div className="skill-detail-meta">
                      <span className="skill-detail-state">
                        {current.enabled ? "Sent with every turn" : "Available on request"}
                      </span>
                      <span className="skill-detail-source">
                        {current.source === "plugin"
                          ? "Installed pack"
                          : current.tags?.includes("market")
                            ? "Skills market · skills.sh"
                            : current.builtin
                              ? "Built in"
                              : "Your file"}
                      </span>
                    </div>

                    <div className="skill-detail-actions">
                      <button type="button" className="button-quiet small" onClick={() => useSkill(current)}>
                        <Icon name="copy" size={13} />
                        Copy command
                      </button>
                      <button type="button" className="button-quiet small" onClick={() => startEdit(current)}>
                        Edit
                      </button>
                      {!current.builtin && (
                        <button
                          type="button"
                          className="button-quiet small danger"
                          onClick={() => {
                            deleteSkill(current.id);
                            setSelected(null);
                            notify(`/${current.name} deleted`);
                          }}
                        >
                          <Icon name="trash" size={13} />
                          Delete
                        </button>
                      )}
                    </div>

                    <pre className="skill-detail-code">{current.instructions}</pre>
                  </>
                ) : (
                  <div className="skills-empty is-detail">
                    <p>Pick a skill to read its procedure.</p>
                    <button type="button" className="text-button" onClick={startCreate}>
                      Write one
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : tab === "market" ? (
          <div className="skills-market">
            <div className="skills-market-head">
              <div>
                <h2>Skills market</h2>
                <p>
                  Live from skills.sh, the catalog behind <code>npx skills add</code>. Add one
                  and its SKILL.md joins your library, switched on.
                </p>
              </div>
              {!marketTerm && (
                <div className="skills-market-views" role="group" aria-label="Ranking">
                  {(
                    [
                      { id: "all-time" as LeaderboardView, label: "All time" },
                      { id: "trending" as LeaderboardView, label: "Trending" },
                    ]
                  ).map((view) => (
                    <button
                      key={view.id}
                      type="button"
                      className={cx(
                        "mcp-market-chip",
                        marketView === view.id && "is-active",
                      )}
                      aria-pressed={marketView === view.id}
                      onClick={() => setMarketView(view.id)}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="skills-market-meta" aria-live="polite">
              {marketTerm
                ? `Search results for “${marketTerm}”`
                : marketView === "trending"
                  ? "Most installed this week"
                  : "Most installed of all time"}
              {marketTotal
                ? ` · ${marketItems.length} of ${marketTotal.toLocaleString()} skills`
                : marketItems.length
                  ? ` · ${marketItems.length} shown`
                  : ""}
            </div>

            {marketError && (
              <div className="mcp-market-error" role="status">
                <span>Could not reach skills.sh: {marketError}</span>
                <button
                  type="button"
                  className="button-quiet small"
                  onClick={() => setMarketReload((value) => value + 1)}
                >
                  Try again
                </button>
              </div>
            )}

            {marketBusy === "loading" && marketItems.length === 0 ? (
              <div className="skills-market-list" aria-label="Loading skills">
                {Array.from({ length: 8 }).map((_, index) => (
                  <div className="skills-market-row is-skeleton" key={index}>
                    <span className="skills-market-rank" />
                    <span className="skills-market-main">
                      <span className="skills-market-name">&nbsp;</span>
                      <span className="skills-market-source">&nbsp;</span>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="skills-market-list">
                {marketItems.map((item, index) => {
                  const added = inLibrary(item);
                  const busy = installingMarket === item.id;
                  return (
                    <div
                      className={cx("skills-market-row", added && "is-added")}
                      key={item.id}
                    >
                      <span className="skills-market-rank">{index + 1}</span>
                      <span className="skills-market-main">
                        <span className="skills-market-name">
                          {item.name}
                          {item.official && <span className="tag">official</span>}
                        </span>
                        <span className="skills-market-source">{item.source}</span>
                      </span>
                      <span
                        className="skills-market-installs"
                        title={`${item.installs.toLocaleString()} installs`}
                      >
                        {formatInstalls(item.installs)} installs
                      </span>
                      <button
                        type="button"
                        className={cx("mcp-add", added ? "is-added" : "button-primary")}
                        disabled={added || busy}
                        onClick={() => void installFromMarket(item)}
                      >
                        {added ? (
                          <>
                            <Icon name="check" size={12} /> Added
                          </>
                        ) : busy ? (
                          "Adding…"
                        ) : (
                          "Add"
                        )}
                      </button>
                    </div>
                  );
                })}
                {marketItems.length === 0 && !marketBusy && !marketError && (
                  <div className="skills-empty">
                    <p>
                      {marketTerm
                        ? `No skill on skills.sh matches “${marketTerm}”.`
                        : "The market returned no skills."}
                    </p>
                    {marketTerm && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setMarketQuery("")}
                      >
                        Back to the ranking
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {marketMore && !marketTerm && (
              <div className="mcp-market-more">
                <button
                  type="button"
                  className="button-quiet"
                  onClick={() => void loadMoreMarket()}
                  disabled={marketBusy === "more"}
                >
                  {marketBusy === "more" ? "Loading…" : "Load more skills"}
                </button>
              </div>
            )}

            <p className="skills-note">
              Installs count CLI installs reported by skills.sh. Every skill keeps its own
              license; Lantas stores the published SKILL.md as-is. You can edit or remove it
              in Library afterwards.
            </p>
          </div>
        ) : (
          <div className="plugin-area">
            <div className="plugin-intro">
              <h2>Packs</h2>
              <p>
                Two to four skills that belong together. Install one and its skills join the
                library, on by default.
              </p>
            </div>

            <div className="plugin-grid">
              {plugins.map((plugin) => {
                const isInstalled =
                  installed.has(plugin.id) ||
                  plugin.skills.every((skill) =>
                    state.skills.some((existing) => existing.name === skill.name),
                  );
                return (
                  <article className={cx("plugin-card", isInstalled && "is-installed")} key={plugin.id}>
                    <div className="plugin-card-head">
                      <div>
                        <h3>{plugin.name}</h3>
                        <p className="plugin-publisher">
                          {plugin.publisher} · v{plugin.version}
                        </p>
                      </div>
                      {isInstalled ? (
                        <span className="plugin-installed">
                          <Icon name="check" size={12} /> Installed
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="button-primary small"
                          onClick={() => install(plugin)}
                        >
                          Install
                        </button>
                      )}
                    </div>
                    <p className="plugin-desc">{plugin.description}</p>
                    <ul className="plugin-skills">
                      {plugin.skills.map((skill) => (
                        <li key={skill.name}>
                          <code>/{skill.name}</code>
                          <span>{skill.description}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="plugin-card-foot">
                      <span className="plugin-cat">{CATEGORY_LABEL[plugin.category]}</span>
                      {isInstalled && (
                        <button type="button" className="text-button" onClick={() => removePlugin(plugin)}>
                          Remove
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
              {plugins.length === 0 && (
                <div className="skills-empty">
                  <p>No pack matches this view.</p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                    }}
                  >
                    Clear the filter
                  </button>
                </div>
              )}
            </div>
            <p className="skills-note">
              Packs install skills only, never code. Every instruction is in{" "}
              <code>src/lib/plugins.ts</code>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
