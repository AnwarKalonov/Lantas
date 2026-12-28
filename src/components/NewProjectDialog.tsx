import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getGithubToken, GithubError, listRepos, type Repo } from "../lib/github";
import { cloneRepoToProject } from "../lib/githubFlow";
import { openExternal } from "../lib/native";
import type { WorkspaceFile } from "../lib/types";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

/** A project connected from GitHub, ready for the sidebar to open. */
export interface ConnectedProject {
  repo: Repo;
  root: string;
  files: WorkspaceFile[];
  reused: boolean;
}

interface NewProjectDialogProps {
  onClose: () => void;
  /** The existing folder picker flow. */
  onChooseFolder: () => void;
  onOpenSettings: () => void;
  onConnected: (project: ConnectedProject) => void;
}

function repoMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function isAuthError(error: unknown): boolean {
  if (error instanceof GithubError) return error.status === 401;
  return /connect github first/i.test(repoMessage(error));
}

/**
 * New project: pick a folder on this Mac, or connect a GitHub repository and
 * clone it into Lantas. Rendered in a portal so the sidebar's overflow and
 * collapse transforms cannot clip the dialog.
 */
export function NewProjectDialog({
  onClose,
  onChooseFolder,
  onOpenSettings,
  onConnected,
}: NewProjectDialogProps) {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [filter, setFilter] = useState("");
  const [cloning, setCloning] = useState<string | null>(null);
  const [cloneError, setCloneError] = useState<{ repo: string; message: string } | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const busy = Boolean(cloning);

  useEffect(() => {
    let alive = true;
    if (!getGithubToken()) {
      setNeedsAuth(true);
      setLoading(false);
      setError("");
      return () => {
        alive = false;
      };
    }
    setLoading(true);
    setNeedsAuth(false);
    setError("");
    listRepos()
      .then((list) => {
        if (!alive) return;
        setRepos(
          [...list].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "")),
        );
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setLoading(false);
        if (isAuthError(reason)) setNeedsAuth(true);
        else setError(repoMessage(reason));
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  useEffect(() => {
    if (!loading && !needsAuth && !error) filterRef.current?.focus();
  }, [loading, needsAuth, error]);

  const matched = useMemo(() => {
    const wanted = filter.trim().toLowerCase();
    if (!wanted) return repos;
    return repos.filter((repo) =>
      `${repo.full_name} ${repo.description ?? ""} ${repo.default_branch}`.toLowerCase().includes(wanted),
    );
  }, [filter, repos]);

  const connect = async (repo: Repo) => {
    if (cloning) return;
    setCloning(repo.full_name);
    setCloneError(null);
    try {
      const project = await cloneRepoToProject(repo);
      onConnected({ repo, root: project.root, files: project.files, reused: project.reused });
    } catch (reason: unknown) {
      setCloneError({ repo: repo.full_name, message: repoMessage(reason) });
    } finally {
      setCloning(null);
    }
  };

  const chooseFolder = () => {
    if (busy) return;
    onClose();
    onChooseFolder();
  };

  const openSettings = () => {
    if (busy) return;
    onClose();
    onOpenSettings();
  };

  const dialog = (
    <div
      className="np-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="np-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="np-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="np-head">
          <div className="np-head-copy">
            <h2 id="np-title">New project</h2>
            <p>Start from a folder on this Mac, or clone one of your GitHub repositories.</p>
          </div>
          <button
            type="button"
            className="np-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <Icon name="close" size={14} />
          </button>
        </header>

        <button
          type="button"
          className="np-choice"
          onClick={chooseFolder}
          disabled={busy}
          autoFocus
        >
          <span className="np-choice-mark" aria-hidden="true">
            <Icon name="folderPlus" size={17} />
          </span>
          <span className="np-choice-copy">
            <strong>Choose a folder on this Mac</strong>
            <small>Use a folder you already have, empty or full of files.</small>
          </span>
          <Icon name="chevronRight" size={14} className="np-choice-go" />
        </button>

        <div className="np-section">
          <div className="np-section-head">
            <span className="np-section-mark" aria-hidden="true">
              <Icon name="branch" size={14} />
            </span>
            <div>
              <h3>Connect to GitHub</h3>
              <p>Pick a repository from your account. Lantas clones it into ~/Lantas and opens it as the project.</p>
            </div>
          </div>

          {needsAuth ? (
            <div className="np-notice">
              <p>
                GitHub is not connected yet. Add a personal access token with repo access in
                Settings → GitHub, then come back here.
              </p>
              <div className="np-notice-actions">
                <button type="button" className="np-primary" onClick={openSettings}>
                  Open GitHub settings
                </button>
                <button
                  type="button"
                  className="np-retry"
                  onClick={() =>
                    void openExternal(
                      "https://github.com/settings/tokens/new?scopes=repo&description=Lantas",
                      "default",
                    )
                  }
                >
                  Create a token on GitHub
                </button>
              </div>
            </div>
          ) : loading ? (
            <div className="np-loading" role="status" aria-live="polite">
              <Icon name="loader" size={14} className="np-spin" />
              <span>Loading your repositories…</span>
            </div>
          ) : error ? (
            <div className="np-error" role="alert">
              <span>Could not load your repositories. {error}</span>
              <button
                type="button"
                className="np-retry"
                onClick={() => setReloadKey((value) => value + 1)}
              >
                Try again
              </button>
            </div>
          ) : repos.length === 0 ? (
            <div className="np-empty">
              <p>No repositories were found on this GitHub account.</p>
            </div>
          ) : (
            <>
              <label className="np-search">
                <Icon name="search" size={13} />
                <input
                  ref={filterRef}
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Search your repositories"
                  spellCheck={false}
                  disabled={busy}
                  aria-label="Search your repositories"
                />
                {filter ? (
                  <button
                    type="button"
                    className="np-search-clear"
                    onClick={() => setFilter("")}
                    aria-label="Clear search"
                    disabled={busy}
                  >
                    <Icon name="close" size={11} />
                  </button>
                ) : null}
              </label>

              {cloneError ? (
                <div className="np-clone-error" role="alert">
                  <Icon name="alert" size={13} />
                  <span>
                    <strong>{cloneError.repo}</strong> could not be cloned. {cloneError.message}
                  </span>
                </div>
              ) : null}

              <div className="np-repos" role="list" aria-busy={busy}>
                {matched.length === 0 ? (
                  <div className="np-empty">
                    <p>No repository matches “{filter.trim()}”.</p>
                  </div>
                ) : (
                  matched.map((repo) => (
                    <button
                      key={repo.full_name}
                      type="button"
                      role="listitem"
                      className={cx("np-repo", cloning === repo.full_name && "is-busy")}
                      onClick={() => void connect(repo)}
                      disabled={busy}
                      title={`Clone ${repo.full_name}`}
                    >
                      <span className="np-repo-mark" aria-hidden="true">
                        <Icon name="book" size={15} />
                      </span>
                      <span className="np-repo-body">
                        <span className="np-repo-title">
                          <span className="np-repo-name">{repo.full_name}</span>
                          <span className={cx("np-badge", repo.private && "is-private")}>
                            {repo.private ? "Private" : "Public"}
                          </span>
                        </span>
                        {repo.description ? (
                          <span className="np-repo-desc">{repo.description}</span>
                        ) : null}
                        <span className="np-repo-meta">
                          <Icon name="branch" size={11} /> {repo.default_branch}
                        </span>
                      </span>
                      <span className="np-repo-action">
                        {cloning === repo.full_name ? (
                          <>
                            <Icon name="loader" size={12} className="np-spin" /> Cloning…
                          </>
                        ) : (
                          "Use repo"
                        )}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
