/**
 * GitHub as a coding workspace, without an IDE.
 *
 * Connect (GitHub CLI or a token), clone a repository into a project folder,
 * edit the files there, then commit and push. Lantas commits to a
 * `lantas/<name>` branch instead of the default branch, like a chat branch in
 * a cloud coding agent, so the default branch stays safe and a pull request is
 * one click away. Every push uses the token in a one-command git header; the
 * remote URL never contains the token.
 */

import type { WorkspaceFile } from "./types";
import { inTauri } from "./native";
import { createPullRequest, getGithubToken, validBranchName } from "./github";
import {
  gitBranches,
  gitCheckout,
  gitClone,
  gitCommit,
  gitInit,
  gitPull,
  gitPush,
  gitRemoteBranches,
  gitSetRemote,
  gitStage,
  gitStatus,
  type GitStatus,
} from "./git";
import { readWorkspaceAt } from "./workspace";

const LINKS_KEY = "lantas.github.links.v1";

export interface LinkedRepo {
  repo: string;
  name: string;
  root: string;
  /** Branch Lantas commits and pushes to. */
  branch: string;
  /** Branch pull requests compare against. */
  base: string;
  cloneUrl: string;
  /** Commit and push after each Build turn that changed files. */
  autoPush: boolean;
  updatedAt: number;
}

export interface RepoLike {
  full_name: string;
  owner?: string;
  name: string;
  clone_url: string;
  default_branch: string;
}

function allLinks(): LinkedRepo[] {
  try {
    const raw = localStorage.getItem(LINKS_KEY);
    const parsed = raw ? (JSON.parse(raw) as LinkedRepo[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter((entry) => entry && entry.root && entry.repo)
      : [];
  } catch {
    return [];
  }
}

function saveAllLinks(links: LinkedRepo[]) {
  try {
    localStorage.setItem(LINKS_KEY, JSON.stringify(links));
  } catch {
    /* the link still works for this session through the panel state */
  }
}

export function listLinkedRepos(): LinkedRepo[] {
  return allLinks();
}

export function getLinkedRepo(root: string): LinkedRepo | null {
  if (!root) return null;
  const clean = root.replace(/\/+$/, "");
  return allLinks().find((entry) => entry.root.replace(/\/+$/, "") === clean) ?? null;
}

export function findLinkByRepo(fullName: string): LinkedRepo | null {
  const wanted = fullName.toLowerCase();
  return allLinks().find((entry) => entry.repo.toLowerCase() === wanted) ?? null;
}

export function setLinkedRepo(root: string, link: LinkedRepo | null) {
  if (!root) return;
  const clean = root.replace(/\/+$/, "");
  const rest = allLinks().filter((entry) => entry.root.replace(/\/+$/, "") !== clean);
  if (link) rest.unshift({ ...link, root: clean, updatedAt: Date.now() });
  saveAllLinks(rest);
}

export function updateLinkedRepo(root: string, patch: Partial<LinkedRepo>): LinkedRepo | null {
  const current = getLinkedRepo(root);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: Date.now() };
  setLinkedRepo(root, next);
  return next;
}

/** `lantas/<slug>` from a request or commit message. */
export function branchSlug(text: string): string {
  const slug = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean)
    .slice(0, 5)
    .join("-")
    .slice(0, 36)
    .replace(/-+$/g, "");
  return slug ? `lantas/${slug}` : "lantas/update";
}

export function uniqueBranchName(text: string, existing: string[] = []): string {
  let base = branchSlug(text);
  if (!validBranchName(base)) base = "lantas/update";
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  let index = 2;
  while (taken.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function compareUrl(repo: string, base: string, branch: string): string {
  return `https://github.com/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
}

export function repoUrl(repo: string): string {
  return `https://github.com/${repo}`;
}

/** Token from a signed-in GitHub CLI (`gh auth login`). Desktop only. */
export async function githubCliToken(): Promise<string> {
  if (!inTauri()) {
    throw new Error("GitHub CLI sign-in needs the desktop app. Paste a personal access token here.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("github_cli_token");
}

async function homeFolder(): Promise<string> {
  const { homeDir } = await import("@tauri-apps/api/path");
  return (await homeDir()).replace(/\/+$/, "");
}

/**
 * Clone a repository into `~/Lantas/<name>` and link it. If the repo was
 * already cloned by Lantas and the folder still exists, open it instead.
 */
export async function cloneRepoToProject(repo: RepoLike): Promise<{
  root: string;
  files: WorkspaceFile[];
  reused: boolean;
}> {
  if (!inTauri()) {
    throw new Error("Cloning needs the desktop app. A browser tab cannot run git.");
  }
  const existing = findLinkByRepo(repo.full_name);
  if (existing) {
    const workspace = await readWorkspaceAt(existing.root).catch(() => null);
    if (workspace) {
      setLinkedRepo(existing.root, { ...existing, cloneUrl: repo.clone_url, base: repo.default_branch });
      return { root: existing.root, files: workspace.files, reused: true };
    }
  }
  const safeName = (repo.name || repo.full_name.split("/")[1] || "repo").replace(/[^A-Za-z0-9._-]/g, "-");
  const safeOwner = (repo.owner || repo.full_name.split("/")[0] || "").replace(/[^A-Za-z0-9._-]/g, "-");
  const baseDir = `${await homeFolder()}/Lantas`;
  const taken = new Set(listLinkedRepos().map((entry) => entry.root.replace(/\/+$/, "")));
  const candidates = [`${baseDir}/${safeName}`];
  if (safeOwner && safeOwner !== safeName) candidates.push(`${baseDir}/${safeOwner}-${safeName}`);
  for (let index = 2; index < 50; index += 1) candidates.push(`${baseDir}/${safeName}-${index}`);
  let root = "";
  for (const candidate of candidates) {
    if (taken.has(candidate)) continue;
    const occupied = await readWorkspaceAt(candidate).catch(() => null);
    if (occupied) continue;
    root = candidate;
    break;
  }
  if (!root) {
    throw new Error("Could not find a free folder name under ~/Lantas. Move an older clone and try again.");
  }
  await gitClone(repo.clone_url, root, getGithubToken() || undefined, undefined);
  const workspace = await readWorkspaceAt(root).catch(() => null);
  if (!workspace) {
    throw new Error(`Cloned into ${root}, but the folder could not be read. Open it from the project list.`);
  }
  setLinkedRepo(root, {
    repo: repo.full_name,
    name: repo.name || safeName,
    root,
    branch: repo.default_branch,
    base: repo.default_branch,
    cloneUrl: repo.clone_url,
    autoPush: true,
    updatedAt: Date.now(),
  });
  return { root, files: workspace.files, reused: false };
}

/** Connect an already open local folder to a GitHub repository. */
export async function linkFolderToRepo(root: string, repo: RepoLike): Promise<LinkedRepo> {
  if (!root) throw new Error("Open a project folder first.");
  if (!inTauri()) throw new Error("Source control needs the desktop app.");
  const status = await gitStatus(root).catch(() => null);
  if (!status?.repo) await gitInit(root);
  await gitSetRemote(root, repo.clone_url);
  const link: LinkedRepo = {
    repo: repo.full_name,
    name: repo.name,
    root,
    // Always start from the repository's default branch. publishLinkedRepo
    // creates or reuses a lantas/… branch on the first push.
    branch: repo.default_branch,
    base: repo.default_branch,
    cloneUrl: repo.clone_url,
    autoPush: true,
    updatedAt: Date.now(),
  };
  setLinkedRepo(root, link);
  return link;
}

/** The linked repo's remote is missing or stale: reset `origin` to its URL. */
export async function ensureLinkedRemote(root: string): Promise<LinkedRepo | null> {
  const link = getLinkedRepo(root);
  if (!link) return null;
  const status = await gitStatus(root).catch(() => null);
  if (!status?.repo) return link;
  const origin = status.remotes.find(([name]) => name === "origin")?.[1] ?? "";
  if (origin !== link.cloneUrl) {
    await gitSetRemote(root, link.cloneUrl);
  }
  return link;
}

/** Current branch state for a linked folder, for the GitHub panel. */
export async function linkedStatus(root: string): Promise<GitStatus | null> {
  if (!root || !inTauri()) return null;
  try {
    return await gitStatus(root);
  } catch {
    return null;
  }
}

export interface PublishOptions {
  /** Commit message. Defaults to a short "Update from Lantas". */
  message?: string;
  /** Text used to name a new `lantas/<slug>` branch. */
  text?: string;
}

export interface PublishResult {
  repo: string;
  branch: string;
  base: string;
  committed: boolean;
  pushed: boolean;
  output: string;
  compareUrl: string;
}

async function commitAll(root: string, message: string): Promise<boolean> {
  await gitStage(root, []);
  const staged = await gitStatus(root);
  if (staged.files.length === 0) return false;
  try {
    await gitCommit(root, message);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (/nothing to commit|no changes added/i.test(reason)) return false;
    if (/author identity unknown|please tell me who you are|unable to auto-detect email/i.test(reason)) {
      throw new Error(
        "Git needs your name and email before it can commit. Run `git config --global user.name \"Your Name\"` and `git config --global user.email \"you@example.com\"` once in Terminal, then try again.",
      );
    }
    throw new Error(reason);
  }
  const afterCommit = await gitStatus(root);
  return afterCommit.files.length === 0 || !afterCommit.files.some((file) => !file.staged);
}

/**
 * Stage every change, commit it, and push to the GitHub repository linked to
 * this folder. Work goes to a `lantas/<slug>` branch, never straight to the
 * default branch. A brand-new empty remote gets the base branch first so a
 * pull request always has a valid target; an empty local folder linked to a
 * remote with history pulls that history before branching.
 */
export async function publishLinkedRepo(root: string, options: PublishOptions = {}): Promise<PublishResult> {
  if (!root) throw new Error("Open a project folder first.");
  if (!inTauri()) throw new Error("Source control needs the desktop app.");
  const link = getLinkedRepo(root);
  if (!link) {
    throw new Error("No GitHub repository is linked to this project. Clone a repo or link this folder in the GitHub tab first.");
  }
  let status = await gitStatus(root);
  if (!status.repo) {
    await gitInit(root);
    status = await gitStatus(root);
  }
  await gitSetRemote(root, link.cloneUrl);

  const token = getGithubToken() || undefined;
  const base = validBranchName(link.base) ? link.base : "";
  if (!base) throw new Error(`The linked base branch "${link.base}" is not a valid branch name. Relink the repository in the GitHub tab.`);
  const message = options.message?.trim() || "Update from Lantas";
  const saved =
    link.branch && link.branch !== base && link.branch.startsWith("lantas/") && validBranchName(link.branch)
      ? link.branch
      : "";

  let remote: string[];
  try {
    remote = await gitRemoteBranches(root, token);
  } catch (error) {
    throw new Error(
      `Could not read branches from ${link.repo}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const remoteEmpty = remote.length === 0;
  const baseOnRemote = remote.includes(base);
  if (!remoteEmpty && !baseOnRemote) {
    throw new Error(
      `${link.repo} has no "${base}" branch on GitHub. Relink the repository so Lantas uses its real default branch.`,
    );
  }

  let local = await gitBranches(root).catch(() => [] as string[]);
  let target = "";
  let committed = false;
  let pushed = false;
  let output = "";

  const pushCurrent = async () => {
    output = await gitPush(root, token);
    pushed = true;
  };
  const switchToBase = async () => {
    if (status.branch === base) return;
    await gitCheckout(root, base, !local.includes(base));
    status = await gitStatus(root);
  };
  const createLantasBranch = async () => {
    local = await gitBranches(root).catch(() => [] as string[]);
    const created = uniqueBranchName(
      options.text || message,
      local.filter((name) => name !== base),
    );
    await gitCheckout(root, created, true);
    target = created;
  };

  if (status.unborn) {
    if (remoteEmpty) {
      // New empty repository: make the first commit on the base branch, then
      // push it, so the lantas/… branch has a parent to compare against.
      await switchToBase();
      committed = await commitAll(root, message);
      await pushCurrent();
      await createLantasBranch();
      await pushCurrent();
    } else {
      await switchToBase();
      try {
        await gitPull(root, token, base);
      } catch (error) {
        throw new Error(
          `This folder has no commits yet and ${link.repo} already has history on ${base}. Pull failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      status = await gitStatus(root);
      await createLantasBranch();
      committed = await commitAll(root, message);
      await pushCurrent();
    }
  } else if (remoteEmpty) {
    // Local repository with commits, empty GitHub repository: publish the base
    // branch first, then put the work on a lantas/… branch.
    await switchToBase();
    committed = await commitAll(root, message);
    await pushCurrent();
    await createLantasBranch();
    await pushCurrent();
  } else {
    const current = status.branch && validBranchName(status.branch) ? status.branch : "";
    if (saved && local.includes(saved)) {
      if (current !== saved) await gitCheckout(root, saved, false);
      target = saved;
    } else if (current.startsWith("lantas/")) {
      target = current;
    } else {
      await createLantasBranch();
    }
    committed = await commitAll(root, message);
    await pushCurrent();
  }

  setLinkedRepo(root, { ...link, base, branch: target, updatedAt: Date.now() });
  return {
    repo: link.repo,
    branch: target,
    base,
    committed,
    pushed,
    output,
    compareUrl: compareUrl(link.repo, base, target),
  };
}

/** Fast-forward pull for the linked project folder. */
export async function pullLinkedRepo(root: string): Promise<string> {
  if (!root) throw new Error("Open a project folder first.");
  await ensureLinkedRemote(root);
  return gitPull(root, getGithubToken() || undefined);
}

/** Open a pull request from the linked branch into its base branch. */
export async function openPullRequestForLink(
  link: LinkedRepo,
  title: string,
  body = "",
): Promise<{ number: number; html_url: string; title: string }> {
  if (!link.branch || link.branch === link.base) {
    throw new Error(
      "Commit and push first: Lantas puts changes on a lantas/… branch, then a pull request can open from it.",
    );
  }
  return createPullRequest(link.repo, {
    title: title.trim() || "Update from Lantas",
    head: link.branch,
    base: link.base,
    body: body.trim() || `Changes made from Lantas on ${link.branch}.`,
  });
}
