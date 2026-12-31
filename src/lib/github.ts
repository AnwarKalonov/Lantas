import { httpFetch } from "./providers";
import type { WorkspaceFile } from "./types";

const TOKEN_KEY = "lantas.github.v1";
const API = "https://api.github.com";

export function getGithubToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setGithubToken(token: string) {
  if (token.trim()) localStorage.setItem(TOKEN_KEY, token.trim());
  else localStorage.removeItem(TOKEN_KEY);
}

export interface Repo {
  full_name: string;
  name: string;
  owner: string;
  private: boolean;
  default_branch: string;
  description: string | null;
  updated_at: string;
  html_url: string;
  clone_url: string;
}

export interface TreeEntry {
  path: string;
  type: "blob" | "tree";
  size?: number;
  sha: string;
}

export class GithubError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

/** A branch name that is safe to put in an API path or a ref. */
export function validBranchName(value: string): boolean {
  if (!value || value.length > 200) return false;
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(value)) return false;
  if (value.startsWith("/") || value.endsWith("/") || value.startsWith(".") || value.endsWith(".")) {
    return false;
  }
  if (value.includes("..") || value.includes("//") || value.includes("@{")) return false;
  return value
    .split("/")
    .every((part) => part.length > 0 && !part.startsWith(".") && !part.endsWith(".lock"));
}

/** Encode a file path for the contents API, refusing traversal segments. */
function contentPath(path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === "..")) {
    throw new GithubError("Invalid file path.");
  }
  return parts.map(encodeURIComponent).join("/");
}

function branchPath(branch: string): string {
  if (!validBranchName(branch)) throw new GithubError(`Invalid branch name: ${branch}`);
  return branch.split("/").map(encodeURIComponent).join("/");
}

/** Resolve a branch name to its head commit SHA. */
async function refSha(fullName: string, branch: string): Promise<string> {
  const ref = await gh<any>(`/repos/${fullName}/git/ref/heads/${branchPath(branch)}`);
  const sha = ref?.object?.sha;
  if (!sha) throw new GithubError(`Could not read the head of ${branch}.`);
  return String(sha);
}

export async function gh<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Never let a crafted repo, branch or path climb to another API route.
  if (/(^|\/)\.\.(\/|$)/.test(path) || /[\\\s]/.test(path)) {
    throw new GithubError("Invalid GitHub API path.");
  }
  const token = getGithubToken();
  if (!token) throw new GithubError("Connect GitHub first — a personal access token with repo scope.");
  const response = await httpFetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    let detail = text.slice(0, 200);
    try {
      detail = JSON.parse(text)?.message ?? detail;
    } catch {
      /* keep raw */
    }
    throw new GithubError(`${response.status} · ${detail}`, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function whoami(): Promise<{ login: string; name: string | null; avatar_url: string }> {
  return gh("/user");
}

export async function listRepos(): Promise<Repo[]> {
  const data = await gh<any[]>(
    "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member",
  );
  return data.map((repo) => ({
    full_name: repo.full_name,
    name: repo.name,
    owner: repo.owner?.login ?? repo.full_name.split("/")[0],
    private: Boolean(repo.private),
    default_branch: repo.default_branch ?? "main",
    description: repo.description,
    updated_at: repo.updated_at,
    html_url: repo.html_url,
    clone_url: repo.clone_url,
  }));
}

export async function getRepo(fullName: string): Promise<Repo> {
  const repo = await gh<any>(`/repos/${fullName}`);
  return {
    full_name: repo.full_name,
    name: repo.name,
    owner: repo.owner?.login ?? fullName.split("/")[0],
    private: Boolean(repo.private),
    default_branch: repo.default_branch ?? "main",
    description: repo.description ?? null,
    updated_at: repo.updated_at ?? "",
    html_url: repo.html_url,
    clone_url: repo.clone_url,
  };
}

export async function listBranches(fullName: string): Promise<string[]> {
  const rows = await gh<any[]>(`/repos/${fullName}/branches?per_page=100`);
  return (rows ?? []).map((row) => String(row.name)).filter(Boolean);
}

/** Create a branch from another branch (default: the repository's default branch). */
export async function createBranch(
  fullName: string,
  branch: string,
  from?: string,
): Promise<void> {
  if (!validBranchName(branch)) throw new GithubError(`Invalid branch name: ${branch}`);
  const base = from?.trim() || (await getRepo(fullName)).default_branch;
  const sha = await refSha(fullName, base);
  await gh(`/repos/${fullName}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
  });
}

export interface PullRequest {
  number: number;
  title: string;
  html_url: string;
  state: string;
}

export async function createPullRequest(
  fullName: string,
  options: { title: string; head: string; base?: string; body?: string },
): Promise<PullRequest> {
  const base = options.base?.trim() || (await getRepo(fullName)).default_branch;
  const pr = await gh<any>(`/repos/${fullName}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: options.title,
      head: options.head,
      base,
      body: options.body ?? "",
    }),
  });
  return {
    number: pr.number,
    title: pr.title,
    html_url: pr.html_url,
    state: pr.state,
  };
}

export interface GithubIssue {
  number: number;
  title: string;
  state: string;
  body: string;
  url: string;
  labels: string[];
}

function mapIssue(raw: any): GithubIssue {
  return {
    number: Number(raw?.number ?? 0),
    title: String(raw?.title ?? ""),
    state: String(raw?.state ?? "open"),
    body: String(raw?.body ?? ""),
    url: String(raw?.html_url ?? ""),
    labels: Array.isArray(raw?.labels)
      ? raw.labels
          .map((label: unknown) =>
            typeof label === "string" ? label : String((label as { name?: unknown })?.name ?? ""),
          )
          .filter(Boolean)
      : [],
  };
}

/** Open (or closed) issues of a repository, newest first. Pull requests are skipped. */
export async function listIssues(fullName: string, state = "open"): Promise<GithubIssue[]> {
  const data = await gh<any[]>(
    `/repos/${fullName}/issues?state=${encodeURIComponent(state)}&sort=updated&per_page=50`,
  );
  return data
    .filter((item) => !item?.pull_request)
    .map(mapIssue)
    .filter((issue) => issue.number > 0);
}

export async function getIssue(fullName: string, number: number): Promise<GithubIssue> {
  return mapIssue(await gh<any>(`/repos/${fullName}/issues/${number}`));
}

export interface CodeSearchHit {
  path: string;
  text: string;
}

/** Code search inside one repository, for the "find where X lives" step. */
export async function searchCode(fullName: string, query: string): Promise<CodeSearchHit[]> {
  const q = `${query} repo:${fullName}`;
  const data = await gh<any>(`/search/code?q=${encodeURIComponent(q)}&per_page=20`, {
    headers: { accept: "application/vnd.github.text-match+json" },
  });
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.map((item: any) => {
    const matches = Array.isArray(item?.text_matches) ? item.text_matches : [];
    const first = matches[0]?.fragment ?? "";
    return { path: String(item?.path ?? ""), text: String(first) };
  });
}

export async function createRepo(name: string, isPrivate: boolean, description = ""): Promise<Repo> {
  const repo = await gh<any>("/user/repos", {
    method: "POST",
    // Empty on purpose: the first push from the open folder creates the branch.
    body: JSON.stringify({ name, private: isPrivate, description, auto_init: false }),
  });
  return {
    full_name: repo.full_name,
    name: repo.name,
    owner: repo.owner.login,
    private: repo.private,
    default_branch: repo.default_branch ?? "main",
    description: repo.description,
    updated_at: repo.updated_at,
    html_url: repo.html_url,
    clone_url: repo.clone_url,
  };
}

export async function getTree(fullName: string, branch: string): Promise<TreeEntry[]> {
  // Resolve the branch to a SHA first: branch names can contain `/`, which
  // does not belong in the single-segment trees path.
  const sha = await refSha(fullName, branch);
  const info = await gh<any>(`/repos/${fullName}/git/trees/${encodeURIComponent(sha)}?recursive=1`);
  return (info.tree ?? []).filter((entry: any) => entry.type === "blob").map((entry: any) => ({
    path: entry.path,
    type: "blob",
    size: entry.size,
    sha: entry.sha,
  }));
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function fromBase64(value: string): string {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const TEXT_FILE = /\.(md|mdx|txt|ts|tsx|js|jsx|json|css|scss|html|yml|yaml|toml|rs|py|go|rb|sh|swift|kt|java|c|h|cpp|sql|env\.example)$/i;

export async function getFile(
  fullName: string,
  path: string,
  branch: string,
): Promise<{ text: string; sha: string }> {
  const data = await gh<any>(
    `/repos/${fullName}/contents/${contentPath(path)}?ref=${encodeURIComponent(branch)}`,
  );
  return { text: fromBase64(data.content ?? ""), sha: data.sha };
}

export async function commitFile(
  fullName: string,
  path: string,
  content: string,
  message: string,
  branch: string,
  sha?: string,
): Promise<void> {
  await gh(`/repos/${fullName}/contents/${contentPath(path)}`, {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: toBase64(content),
      branch,
      ...(sha ? { sha } : {}),
    }),
  });
}

/** Pull a repo into the Code tab as a readable snapshot. */
export async function loadRepo(
  fullName: string,
  branch: string,
  limit = 60,
): Promise<WorkspaceFile[]> {
  const tree = await getTree(fullName, branch);
  const skip =
    /(^|\/)(node_modules|dist|build|out|vendor|\.next|coverage|package-lock\.json|bun\.lock|yarn\.lock|pnpm-lock\.yaml)(\/|$)|\.(min\.(js|css)|map|lockb?)$/i;
  const candidates = tree
    .filter((entry) => TEXT_FILE.test(entry.path) && (entry.size ?? 0) < 120_000 && !skip.test(entry.path))
    .sort((a, b) => {
      // Instruction files and manifests first, then small source files.
      const priority = (path: string) =>
        /(^|\/)(AGENTS\.md|README\.md|package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/.test(path) ? 0 : 1;
      return priority(a.path) - priority(b.path) || (a.size ?? 0) - (b.size ?? 0);
    })
    .slice(0, limit);

  const files: WorkspaceFile[] = [];
  for (const entry of candidates) {
    try {
      const file = await getFile(fullName, entry.path, branch);
      files.push({
        id: `${fullName}:${entry.path}`,
        name: entry.path.split("/").pop() ?? entry.path,
        path: `${fullName}/${entry.path}`,
        size: entry.size ?? file.text.length,
        text: file.text,
        added: 0,
      });
    } catch {
      /* skip unreadable blob */
    }
  }
  return files;
}
