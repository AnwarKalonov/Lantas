import { inTauri } from "./native";
import { getGithubToken } from "./github";

/**
 * Local git through Tauri. Credentials stay with git's Keychain / `gh` /
 * credential-helper setup; a connected GitHub token is forwarded only for the
 * one HTTPS push or pull command.
 */

async function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!inTauri()) {
    throw new Error("Source control needs the desktop app. A browser tab cannot run git.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export interface GitFile {
  path: string;
  status: string;
  staged: boolean;
}

export interface GitCommit {
  hash: string;
  subject: string;
  author: string;
  when: string;
}

export interface GitStatus {
  repo: boolean;
  /** True when the repository has no commits yet. */
  unborn?: boolean;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  files: GitFile[];
  remotes: [string, string][];
  commits: GitCommit[];
}

export async function gitStatus(root: string): Promise<GitStatus> {
  if (!root) {
    return {
      repo: false,
      unborn: false,
      branch: "",
      upstream: "",
      ahead: 0,
      behind: 0,
      files: [],
      remotes: [],
      commits: [],
    };
  }
  const raw = await call<string>("git_status", { root });
  return JSON.parse(raw) as GitStatus;
}

export const gitDiff = (root: string, path: string | null, staged = false) =>
  call<string>("git_diff", { root, path, staged });

export const gitStage = (root: string, paths: string[] = []) =>
  call<string>("git_stage", { root, paths });

export const gitUnstage = (root: string, paths: string[] = []) =>
  call<string>("git_unstage", { root, paths });

export const gitCommit = (root: string, message: string) =>
  call<string>("git_commit", { root, message });

export const gitPush = (root: string, token?: string) =>
  call<string>("git_push", { root, token: (token ?? getGithubToken()) || null });

export const gitPull = (root: string, token?: string, branch?: string) =>
  call<string>("git_pull", {
    root,
    token: (token ?? getGithubToken()) || null,
    branch: branch || null,
  });

export const gitInit = (root: string) => call<string>("git_init", { root });

export const gitSetRemote = (root: string, url: string) =>
  call<string>("git_set_remote", { root, url });

export const gitBranches = (root: string) => call<string[]>("git_branches", { root });

/** Branch names that exist on `origin` (empty when the remote has no commits). */
export const gitRemoteBranches = (root: string, token?: string) =>
  call<string[]>("git_remote_branches", { root, token: (token ?? getGithubToken()) || null });

export const gitCheckout = (root: string, branch: string, create = false) =>
  call<string>("git_checkout", { root, branch, create });

/** Clone a repository into a folder. The token is used only for this clone. */
export const gitClone = (url: string, dest: string, token?: string, branch?: string) =>
  call<string>("git_clone", { url, dest, token: token || null, branch: branch || null });

/** Token from a signed-in GitHub CLI (`gh auth token`). Desktop only. */
export const githubCliToken = () => call<string>("github_cli_token");

/** `owner/repo` from an https or ssh remote, for a GitHub link. */
export function repoNamespace(remote: string | undefined): string | null {
  if (!remote) return null;
  const https = /^https?:\/\/[^/]*github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(remote);
  if (https) return https[1];
  const ssh = /^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?$/i.exec(remote);
  return ssh ? ssh[1] : null;
}

export function statusLabel(status: string): string {
  switch (status) {
    case "A":
      return "A";
    case "D":
      return "D";
    case "R":
      return "R";
    case "U":
      return "!";
    default:
      return "M";
  }
}
