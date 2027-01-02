import { b64Decode, b64Encode, errorText } from "./util";

/**
 * GitHub on the phone: list the user's repos, read and write files through
 * the GitHub REST API, and create repos. This gives projects a GitHub home
 * without needing git or a terminal on the phone.
 */

const API = "https://api.github.com";

export interface GitHubRepo {
  full_name: string;
  name: string;
  private: boolean;
  default_branch: string;
  description: string | null;
  updated_at: string;
  owner: string;
}

export interface GitHubEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
}

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const key = String(token ?? "").trim();
  if (!key) throw new Error("Connect GitHub first: open Settings → Integrations and paste a GitHub token.");
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${key}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "Lantas-Mobile",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data?.message ?? response.statusText ?? "";
    if (response.status === 401) {
      throw new Error("GitHub did not accept the token. Check it in Settings → Integrations.");
    }
    if (response.status === 403) {
      throw new Error(`GitHub refused that request (403): ${detail || "rate limit or missing scope"}`);
    }
    throw new Error(`GitHub answered ${response.status}${detail ? `: ${detail}` : ""}.`);
  }
  return data as T;
}

export async function githubUser(token: string): Promise<{ login: string; name: string; avatar: string }> {
  const data = await gh<any>(token, "/user");
  return { login: String(data?.login ?? ""), name: String(data?.name ?? ""), avatar: String(data?.avatar_url ?? "") };
}

export async function githubRepos(token: string): Promise<GitHubRepo[]> {
  const data = await gh<any[]>(
    token,
    "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member",
  );
  return (Array.isArray(data) ? data : []).map((repo) => ({
    full_name: String(repo.full_name),
    name: String(repo.name),
    private: Boolean(repo.private),
    default_branch: String(repo.default_branch ?? "main"),
    description: repo.description ? String(repo.description) : null,
    updated_at: String(repo.updated_at ?? ""),
    owner: String(repo.owner?.login ?? repo.full_name.split("/")[0]),
  }));
}

export async function githubList(token: string, repo: string, path = "", ref?: string): Promise<GitHubEntry[]> {
  const cleanRepo = repo.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(cleanRepo)) throw new Error("Give the repo as owner/name, e.g. AnwarKalonov/Lantas.");
  const cleanPath = String(path ?? "").replace(/^\/+|\/+$/g, "");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const data = await gh<any>(token, `/repos/${cleanRepo}/contents/${cleanPath}${query}`);
  const rows = Array.isArray(data) ? data : [data];
  return rows.map((row) => ({
    name: String(row?.name ?? ""),
    path: String(row?.path ?? ""),
    type: row?.type === "dir" ? "dir" : "file",
    size: typeof row?.size === "number" ? row.size : undefined,
  }));
}

export async function githubReadFile(
  token: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<{ path: string; content: string; sha: string }> {
  const cleanRepo = repo.trim();
  const cleanPath = String(path ?? "").replace(/^\/+/, "");
  if (!cleanPath) throw new Error("Give the file path in the repo.");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const data = await gh<any>(token, `/repos/${cleanRepo}/contents/${encodeURI(cleanPath)}${query}`);
  if (Array.isArray(data) || data?.type === "dir") throw new Error(`"${cleanPath}" is a folder, not a file.`);
  const raw = String(data?.content ?? "");
  const content = data?.encoding === "base64" ? b64Decode(raw) : raw;
  return { path: cleanPath, content, sha: String(data?.sha ?? "") };
}

export async function githubWriteFile(
  token: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  branch?: string,
): Promise<{ path: string; sha: string }> {
  const cleanRepo = repo.trim();
  const cleanPath = String(path ?? "").replace(/^\/+/, "");
  if (!cleanPath) throw new Error("Give the file path in the repo.");
  let sha: string | undefined;
  try {
    const existing = await githubReadFile(token, cleanRepo, cleanPath, branch);
    sha = existing.sha || undefined;
  } catch (error) {
    if (!/404|does not exist|empty/i.test(errorText(error))) throw error;
  }
  const data = await gh<any>(token, `/repos/${cleanRepo}/contents/${encodeURI(cleanPath)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      message: message || `Update ${cleanPath} from Lantas`,
      content: b64Encode(content),
      ...(sha ? { sha } : {}),
      ...(branch ? { branch } : {}),
    }),
  });
  return { path: cleanPath, sha: String(data?.content?.sha ?? "") };
}

export async function githubCreateRepo(
  token: string,
  name: string,
  isPrivate: boolean,
): Promise<GitHubRepo> {
  const clean = name.trim();
  if (!/^[\w.-]+$/.test(clean)) throw new Error("Use letters, numbers, dots or dashes for the repo name.");
  const data = await gh<any>(token, "/user/repos", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: clean, private: isPrivate, auto_init: true }),
  });
  return {
    full_name: String(data.full_name),
    name: String(data.name),
    private: Boolean(data.private),
    default_branch: String(data.default_branch ?? "main"),
    description: data.description ? String(data.description) : null,
    updated_at: String(data.updated_at ?? ""),
    owner: String(data.owner?.login ?? ""),
  };
}
