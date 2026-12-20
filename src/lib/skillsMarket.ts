import { httpFetch } from "./providers";
import { inTauri } from "./native";
import { parseSkillMarkdown } from "./skills";
import type { Skill, SkillCategory } from "./types";

/**
 * Live skills market backed by skills.sh.
 *
 * skills.sh is the open catalog behind `npx skills add` (vercel-labs/skills,
 * MIT). Its CLI endpoints are keyless:
 *   GET /api/search?q=<term>&limit=50         → { skills: [...] }
 *   GET /api/skills/{trending|all-time}/{n}   → ranked leaderboard
 *   GET /api/download/{owner}/{repo}/{slug}   → { files: [{ path, contents }] }
 * Installing a skill downloads its SKILL.md and adds it to the local library.
 */

const SKILLS_DIRECT = "https://skills.sh";
const SKILLS_PROXY = "/skills-sh";

function skillsBase(): string {
  if (inTauri()) return SKILLS_DIRECT;
  if (typeof import.meta !== "undefined" && import.meta.env?.DEV) return SKILLS_PROXY;
  return SKILLS_DIRECT;
}

export interface MarketSkill {
  /** Canonical handle: owner/repo/skillId */
  id: string;
  /** owner/repo on GitHub or any git host. */
  source: string;
  skillId: string;
  name: string;
  installs: number;
  official?: boolean;
}

export interface MarketSkillFile {
  path: string;
  contents: string;
}

export interface MarketSkillDetail {
  files: MarketSkillFile[];
  hash?: string;
}

export type LeaderboardView = "trending" | "all-time";

export interface LeaderboardPage {
  skills: MarketSkill[];
  hasMore: boolean;
  total?: number;
  page: number;
}

const TTL = 5 * 60_000;
const memory = new Map<string, { at: number; value: unknown }>();

function cacheGet<T>(key: string): T | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL) {
    memory.delete(key);
    return null;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown): void {
  memory.set(key, { at: Date.now(), value });
  // Keep the map small: drop the oldest entries past 120 keys.
  if (memory.size > 120) {
    const oldest = [...memory.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) memory.delete(oldest[0]);
  }
}

async function marketFetch(path: string): Promise<unknown> {
  const response = await httpFetch(`${skillsBase()}${path}`, {
    method: "GET",
    headers: { accept: "application/json" },
  });
  if (response.status === 429) {
    throw new Error("skills.sh asked Lantas to slow down. Wait a few seconds and try again.");
  }
  if (!response.ok) {
    throw new Error(`skills.sh answered ${response.status}.`);
  }
  return response.json();
}

function normalizeSkill(raw: unknown): MarketSkill | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const source = typeof item.source === "string" ? item.source.trim() : "";
  const skillId = typeof item.skillId === "string" ? item.skillId.trim() : "";
  if (!source || !skillId) return null;
  const name =
    typeof item.name === "string" && item.name.trim() ? item.name.trim() : skillId;
  const installs = Number(item.installs);
  return {
    id: typeof item.id === "string" && item.id ? item.id : `${source}/${skillId}`,
    source,
    skillId,
    name,
    installs: Number.isFinite(installs) ? installs : 0,
    official: Boolean(item.isOfficial),
  };
}

/** Search the skills.sh catalog. Two or more characters work best. */
export async function searchSkillsMarket(
  query: string,
  limit = 50,
): Promise<MarketSkill[]> {
  const term = query.trim();
  if (!term) return [];
  const key = `search:${term.toLowerCase()}:${limit}`;
  const cached = cacheGet<MarketSkill[]>(key);
  if (cached) return cached;
  const data = (await marketFetch(
    `/api/search?q=${encodeURIComponent(term)}&limit=${limit}`,
  )) as { skills?: unknown[] };
  const skills = (data.skills ?? [])
    .map(normalizeSkill)
    .filter((item): item is MarketSkill => Boolean(item));
  cacheSet(key, skills);
  return skills;
}

/** One leaderboard page from skills.sh (trending or all-time). */
export async function fetchSkillsLeaderboard(
  view: LeaderboardView,
  page = 1,
): Promise<LeaderboardPage> {
  const key = `board:${view}:${page}`;
  const cached = cacheGet<LeaderboardPage>(key);
  if (cached) return cached;
  const data = (await marketFetch(`/api/skills/${view}/${page}`)) as {
    skills?: unknown[];
    hasMore?: boolean;
    total?: number;
  };
  const result: LeaderboardPage = {
    skills: (data.skills ?? [])
      .map(normalizeSkill)
      .filter((item): item is MarketSkill => Boolean(item)),
    hasMore: data.hasMore !== false,
    total: typeof data.total === "number" ? data.total : undefined,
    page,
  };
  cacheSet(key, result);
  return result;
}

/** Full skill snapshot: every file the skill ships, including SKILL.md. */
export async function fetchSkillDetail(
  skill: Pick<MarketSkill, "source" | "skillId">,
): Promise<MarketSkillDetail> {
  const [owner, ...rest] = skill.source.split("/");
  const repo = rest.join("/");
  if (!owner || !repo) {
    throw new Error("This skill has no GitHub source to download from.");
  }
  const key = `detail:${skill.source}/${skill.skillId}`;
  const cached = cacheGet<MarketSkillDetail>(key);
  if (cached) return cached;
  const data = (await marketFetch(
    `/api/download/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo,
    )}/${encodeURIComponent(skill.skillId)}`,
  )) as { files?: unknown; hash?: unknown };
  const files: MarketSkillFile[] = [];
  if (Array.isArray(data.files)) {
    for (const entry of data.files) {
      if (!entry || typeof entry !== "object") continue;
      const file = entry as Record<string, unknown>;
      if (typeof file.path !== "string" || typeof file.contents !== "string") continue;
      files.push({ path: file.path, contents: file.contents });
    }
  }
  if (!files.length) {
    throw new Error("skills.sh returned no files for this skill.");
  }
  const detail: MarketSkillDetail = {
    files,
    hash: typeof data.hash === "string" ? data.hash : undefined,
  };
  cacheSet(key, detail);
  return detail;
}

function slug(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9/_-]/g, "")
    .toLowerCase();
}

const CATEGORY_RULES: Array<{ id: SkillCategory; pattern: RegExp }> = [
  {
    id: "security",
    pattern: /\b(security|auth|owasp|vulnerab|penetration|pentest|encrypt|privacy|audit)\b/i,
  },
  {
    id: "data",
    pattern: /\b(sql|database|postgres|sqlite|pandas|data|analytics|spreadsheet|excel|chart|warehouse)\b/i,
  },
  {
    id: "design",
    pattern: /\b(design|css|ui|ux|figma|tailwind|layout|font|typography|brand|logo|canvas)\b/i,
  },
  {
    id: "writing",
    pattern: /\b(write|writing|copy|content|blog|docs|documentation|grammar|edit|translat|summar)\b/i,
  },
  {
    id: "product",
    pattern: /\b(product|roadmap|spec|prd|user research|feedback|pricing|launch|marketing|growth)\b/i,
  },
  {
    id: "engineering",
    pattern: /\b(code|react|typescript|javascript|python|rust|test|deploy|git|api|refactor|debug)\b/i,
  },
];

export function categoryForSkill(...parts: string[]): SkillCategory {
  const text = parts.join(" ");
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(text)) return rule.id;
  }
  return "engineering";
}

/** Finds the real SKILL.md among the files a skill snapshot returned. */
export function findSkillFile(files: MarketSkillFile[]): MarketSkillFile | null {
  const skillFiles = files
    .filter((file) => /(^|\/)skill\.md$/i.test(file.path))
    .sort((a, b) => a.path.length - b.path.length);
  if (skillFiles.length) return skillFiles[0];
  const marked = files.find((file) => /\.md$/i.test(file.path) && /^---[\s\S]*?name:/i.test(file.contents));
  return marked ?? null;
}

export interface MarketInstall {
  skill: Omit<Skill, "id">;
  path: string;
  files: number;
}

/**
 * Downloads a market skill and prepares it for the local library. The
 * instructions come from SKILL.md; supporting files stay linked in the
 * description so the user knows where the skill came from.
 */
export async function resolveMarketSkill(skill: MarketSkill): Promise<MarketInstall> {
  const detail = await fetchSkillDetail(skill);
  const main = findSkillFile(detail.files);
  if (!main) {
    throw new Error("No SKILL.md was found in this skill's files.");
  }
  const parsed = parseSkillMarkdown(main.path, main.contents);
  if (!parsed) {
    throw new Error("This skill's SKILL.md is empty or has no instructions.");
  }
  const name = slug(parsed.name) || slug(skill.skillId) || slug(skill.name);
  const category = categoryForSkill(
    name,
    parsed.name,
    parsed.description,
    parsed.instructions.slice(0, 2000),
  );
  const extra = detail.files.filter((file) => file.path !== main.path).length;
  const description = (
    parsed.description ||
    `Skill from ${skill.source} on skills.sh`
  ).slice(0, 220);
  return {
    skill: {
      name,
      description,
      instructions: parsed.instructions,
      enabled: true,
      category,
      source: "custom",
      tags: ["market", skill.source, ...(extra ? [`${extra} extra files`] : [])],
    },
    path: main.path,
    files: detail.files.length,
  };
}

/** 254754 -> "254.8k". */
export function formatInstalls(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}
