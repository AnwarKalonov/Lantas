import { useEffect, useRef, useState } from "react";
import {
  GithubError,
  createRepo,
  getGithubToken,
  listRepos,
  setGithubToken,
  whoami,
  type Repo,
} from "../lib/github";
import {
  cloneRepoToProject,
  compareUrl,
  getLinkedRepo,
  githubCliToken,
  linkFolderToRepo,
  linkedStatus,
  listLinkedRepos,
  openPullRequestForLink,
  pullLinkedRepo,
  publishLinkedRepo,
  repoUrl,
  setLinkedRepo,
  updateLinkedRepo,
  type LinkedRepo,
} from "../lib/githubFlow";
import type { GitStatus } from "../lib/git";
import { inTauri } from "../lib/native";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * GitHub without an IDE: connect with GitHub CLI or a token, clone a repo into
 * a local project folder, and let Lantas commit and push to a `lantas/<name>`
 * branch. Auto save pushes after each Build turn that changed files; the
 * manual Commit & push and Create PR buttons do the same on demand.
 */
export function GitHubPanel() {
  const { state, notify } = useStore();
  const [connected, setConnected] = useState(() => Boolean(getGithubToken()));
  const [token, setToken] = useState("");
  const [login, setLogin] = useState("");
  const [repos, setRepos] = useState<Repo[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newName, setNewName] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [link, setLink] = useState<LinkedRepo | null>(() => getLinkedRepo(state.workspaceRoot));
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [prUrl, setPrUrl] = useState("");

  const refresh = async (candidate?: string) => {
    if (candidate !== undefined) setGithubToken(candidate);
    setBusy("repos");
    setError("");
    try {
      const me = await whoami();
      const list = await listRepos();
      setLogin(me.login);
      setRepos(list);
      setConnected(Boolean(getGithubToken()));
      if (candidate !== undefined) setToken("");
    } catch (caught) {
      // A rejected token must not leave the panel looking connected.
      if (candidate !== undefined || (caught instanceof GithubError && caught.status === 401)) {
        setGithubToken("");
        setConnected(false);
      }
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const refreshLinkState = async (root = state.workspaceRoot) => {
    const next = getLinkedRepo(root);
    setLink(next);
    if (!next) {
      setStatus(null);
      return;
    }
    setStatus(await linkedStatus(next.root));
  };

  useEffect(() => {
    if (connected) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setPrUrl("");
    void refreshLinkState(state.workspaceRoot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.workspaceRoot]);

  const panelRef = useRef<HTMLElement | null>(null);
  const [focusFlash, setFocusFlash] = useState(false);
  useEffect(() => {
    const onFocus = () => {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setFocusFlash(true);
      window.setTimeout(() => setFocusFlash(false), 1600);
    };
    window.addEventListener("lantas:github-focus", onFocus);
    return () => window.removeEventListener("lantas:github-focus", onFocus);
  }, []);

  useEffect(() => {
    const onPushed = (event: Event) => {
      const detail = (event as CustomEvent<{ error?: string; repo?: string; branch?: string }>).detail;
      if (detail?.error) {
        setError(`Auto save to GitHub failed: ${detail.error}`);
        setNotice("");
      } else if (detail?.repo && detail?.branch) {
        setError("");
        setNotice(`Pushed to ${detail.repo} · ${detail.branch}`);
      }
      void refreshLinkState();
    };
    window.addEventListener("lantas:github-pushed", onPushed);
    return () => window.removeEventListener("lantas:github-pushed", onPushed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.workspaceRoot]);

  const connectCli = async () => {
    setBusy("cli");
    setError("");
    try {
      const cliToken = await githubCliToken();
      await refresh(cliToken);
      if (getGithubToken()) notify("Connected to GitHub with GitHub CLI");
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = () => {
    setGithubToken("");
    setConnected(false);
    setLogin("");
    setRepos([]);
    setToken("");
    setError("");
    setNotice("");
  };

  const openLinkedProject = (target: LinkedRepo) => {
    window.dispatchEvent(
      new CustomEvent("lantas:github-open-repo", {
        detail: { root: target.root, repo: target.repo, branch: target.branch },
      }),
    );
  };

  const clone = async (entry: Repo) => {
    setBusy(`clone:${entry.full_name}`);
    setError("");
    setNotice("");
    try {
      const cloned = await cloneRepoToProject(entry);
      const linked = getLinkedRepo(cloned.root);
      if (linked) setLink(linked);
      window.dispatchEvent(
        new CustomEvent("lantas:github-open-repo", {
          detail: { root: cloned.root, repo: entry.full_name, branch: entry.default_branch },
        }),
      );
      notify(`${cloned.reused ? "Opened" : "Cloned"} ${entry.full_name}`);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const linkCurrentFolder = async (entry: Repo) => {
    if (!state.workspaceRoot) {
      setError("Open a project folder first, then link it to a repository.");
      return;
    }
    setBusy(`link:${entry.full_name}`);
    setError("");
    setNotice("");
    try {
      const linked = await linkFolderToRepo(state.workspaceRoot, entry);
      setLink(linked);
      await refreshLinkState(linked.root);
      notify(`${entry.full_name} linked to this folder`);
      setNotice(
        `Linked to ${entry.full_name}. Commit & push stages the folder and creates a lantas/… branch.`,
      );
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const toggleAutoPush = (value: boolean) => {
    if (!link) return;
    const next = updateLinkedRepo(link.root, { autoPush: value });
    if (next) setLink(next);
    setNotice(
      value
        ? "Auto save is on: each Build turn that changes files commits and pushes to GitHub."
        : "Auto save is off. Files stay in the project folder until you commit and push.",
    );
  };

  const commitAndPush = async () => {
    if (!link) return;
    setBusy("push");
    setError("");
    setNotice("");
    try {
      const published = await publishLinkedRepo(link.root, {
        message: commitMessage.trim() || "Update from Lantas",
        text: commitMessage.trim() || state.workspaceName || link.name,
      });
      setCommitMessage("");
      setPrUrl(published.compareUrl);
      setNotice(
        `${published.committed ? "Committed and pushed" : "Pushed"} to ${published.repo} · ${published.branch}${
          published.base && published.branch !== published.base
            ? ` (pull request base: ${published.base})`
            : ""
        }`,
      );
      notify(`Pushed to ${published.repo} · ${published.branch}`);
      await refreshLinkState(link.root);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const createPr = async () => {
    if (!link) return;
    setBusy("pr");
    setError("");
    setNotice("");
    try {
      const current = getLinkedRepo(link.root) ?? link;
      const pr = await openPullRequestForLink(
        current,
        prTitle.trim() || commitMessage.trim() || "Update from Lantas",
      );
      setPrUrl(pr.html_url);
      setPrTitle("");
      setNotice(`Pull request #${pr.number} opened for ${current.branch} → ${current.base}`);
      notify(`Pull request #${pr.number} opened`);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const pull = async () => {
    if (!link) return;
    setBusy("pull");
    setError("");
    setNotice("");
    try {
      const output = await pullLinkedRepo(link.root);
      setNotice(output.split("\n").filter(Boolean).slice(-3).join(" ") || "Pulled");
      await refreshLinkState(link.root);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  const unlink = () => {
    if (!link) return;
    setLinkedRepo(link.root, null);
    setLink(null);
    setStatus(null);
    setPrUrl("");
    setNotice("Unlinked this folder. The local files and the GitHub repository are unchanged.");
  };

  const filtered = repos.filter((entry) =>
    query.trim() ? entry.full_name.toLowerCase().includes(query.trim().toLowerCase()) : true,
  );
  const linkedRepos = listLinkedRepos();
  const branchNow = status?.branch || link?.branch || "";
  const needsBranch = Boolean(link && branchNow && branchNow === link.base);

  return (
    <section className={cx("gh-panel", focusFlash && "is-focus")} ref={panelRef}>
      {focusFlash && <style>{".gh-panel.is-focus{outline:1px solid var(--accent);outline-offset:6px;border-radius:14px}"}</style>}
      <div className="gh-head">
        <div>
          <h2>GitHub</h2>
          <p className="gh-lede">
            Connect with GitHub CLI or a token. Clone a repo into a project folder and Lantas commits
            and pushes to a <code>lantas/…</code> branch, so work needs no IDE.
          </p>
        </div>
        {connected ? (
          <div className="gh-account">
            <span className="status-dot is-ok" />
            <span>{login || "connected"}</span>
            <button type="button" className="text-button" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        ) : (
          <span className="tag">not connected</span>
        )}
      </div>

      {!connected && (
        <div className="gh-connect">
          <div className="gh-connect-actions">
            <button
              type="button"
              className="button-primary"
              disabled={!inTauri() || busy !== null}
              onClick={() => void connectCli()}
            >
              {busy === "cli" ? "Signing in" : "Sign in with GitHub CLI"}
            </button>
            <span className="gh-lede">
              {inTauri()
                ? "Uses the account from gh auth login. Nothing else to paste."
                : "GitHub CLI sign-in needs the desktop app."}
            </span>
          </div>
          <div className="gh-connect-actions">
            <label className="field gh-token-field">
              <span>Personal access token</span>
              <input
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="github_pat_… or ghp_…"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <button
              type="button"
              className="button-quiet"
              disabled={!token.trim() || busy !== null}
              onClick={() => void refresh(token.trim())}
            >
              Connect with token
            </button>
            <a
              className="text-button"
              href="https://github.com/settings/tokens/new?scopes=repo&description=Lantas"
              target="_blank"
              rel="noreferrer"
            >
              Create a token
            </a>
          </div>
          <p className="page-note">
            Needs <code>repo</code> scope (classic) or Contents + Metadata read/write plus Pull requests
            (fine-grained). The token stays on this machine.
          </p>
        </div>
      )}

      {error && <p className="status-line is-error">{error}</p>}
      {notice && !error && <p className="gh-notice">{notice}</p>}

      {connected && link && (
        <div className="gh-local">
          <div className="gh-local-head">
            <div>
              <span className="gh-local-repo">
                <Icon name="folder" size={14} />
                <a href={repoUrl(link.repo)} target="_blank" rel="noreferrer">
                  {link.repo}
                </a>
              </span>
              <span className="gh-local-meta">
                {branchNow || link.branch}
                {status?.upstream ? ` → ${status.upstream}` : " (no upstream yet)"}
                {status && (status.ahead || status.behind)
                  ? ` · ahead ${status.ahead}, behind ${status.behind}`
                  : ""}
                {status?.files.length ? ` · ${status.files.length} changed` : " · clean"}
              </span>
              <span className="gh-local-path mono">{link.root}</span>
            </div>
            <div className="gh-local-actions">
              {link.root !== state.workspaceRoot && (
                <button
                  type="button"
                  className="button-quiet small"
                  onClick={() => openLinkedProject(link)}
                >
                  Open project
                </button>
              )}
              <a
                className="text-button"
                href={repoUrl(link.repo)}
                target="_blank"
                rel="noreferrer"
              >
                Open on GitHub
              </a>
            </div>
          </div>

          {status?.files.length ? (
            <div className="gh-local-files">
              {status.files.slice(0, 8).map((file) => (
                <span className="mono" key={file.path}>
                  {file.status} {file.path}
                </span>
              ))}
              {status.files.length > 8 && (
                <span className="mono">… {status.files.length - 8} more</span>
              )}
            </div>
          ) : null}

          <label className="toggle-inline">
            <input
              type="checkbox"
              checked={link.autoPush}
              onChange={(event) => toggleAutoPush(event.target.checked)}
            />
            Auto save to GitHub after each Build turn that changes files
          </label>

          <div className="gh-branch-row">
            <input
              className="gh-commit-message"
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder="Commit message (why this change)"
              spellCheck={false}
            />
            <button
              type="button"
              className="button-primary"
              disabled={busy !== null}
              onClick={() => void commitAndPush()}
            >
              {busy === "push" ? "Pushing" : "Commit & push"}
            </button>
            <button
              type="button"
              className="button-quiet"
              disabled={busy !== null}
              onClick={() => void pull()}
            >
              {busy === "pull" ? "Pulling" : "Pull"}
            </button>
            <button type="button" className="button-quiet" disabled={busy !== null} onClick={unlink}>
              Unlink
            </button>
          </div>
          {needsBranch && (
            <p className="page-note gh-local-note">
              This folder is on <code>{link.base}</code>. The first commit &amp; push creates a{" "}
              <code>lantas/…</code> branch from the message, so <code>{link.base}</code> stays safe.
            </p>
          )}

          <div className="gh-branch-row">
            <input
              className="gh-commit-message"
              value={prTitle}
              onChange={(event) => setPrTitle(event.target.value)}
              placeholder="Pull request title"
              spellCheck={false}
            />
            <button
              type="button"
              className="button-quiet"
              disabled={busy !== null || needsBranch}
              onClick={() => void createPr()}
            >
              {busy === "pr" ? "Opening PR" : "Create PR"}
            </button>
            {prUrl && (
              <a className="text-button" href={prUrl} target="_blank" rel="noreferrer">
                {prUrl.includes("/pull/") ? "Open pull request" : "Review changes on GitHub"}
              </a>
            )}
          </div>
          {link.branch !== link.base && (
            <p className="page-note gh-local-note">
              Pull request target: <code>{link.branch}</code> → <code>{link.base}</code>
              {" · "}
              <a
                href={compareUrl(link.repo, link.base, link.branch)}
                target="_blank"
                rel="noreferrer"
              >
                compare on GitHub
              </a>
            </p>
          )}
        </div>
      )}

      {connected && !link && state.workspaceRoot && (
        <p className="page-note gh-local-note">
          This folder is not linked to GitHub yet. Clone a repository below, or link this folder to one
          with <b>Link folder</b>.
        </p>
      )}

      {connected && (
        <>
          <div className="gh-toolbar">
            <label className="code-filter gh-search">
              <Icon name="search" size={13} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a repository"
                spellCheck={false}
              />
            </label>
            <button type="button" className="button-quiet" onClick={() => void refresh()} disabled={busy !== null}>
              {busy === "repos" ? "Loading" : "Refresh"}
            </button>
          </div>

          <div className="gh-repos">
            {filtered.map((entry) => {
              const linked = linkedRepos.find((item) => item.repo === entry.full_name);
              const cloning = busy === `clone:${entry.full_name}`;
              const linking = busy === `link:${entry.full_name}`;
              return (
                <div className="gh-repo" key={entry.full_name}>
                  <div className="gh-repo-main">
                    <span className="gh-repo-name">
                      <Icon name="folder" size={13} />
                      {entry.full_name}
                      {entry.private && <span className="tag">private</span>}
                      {linked && <span className="tag">linked</span>}
                    </span>
                    <span className="gh-repo-desc">
                      {entry.description || "No description"} · {entry.default_branch}
                    </span>
                  </div>
                  <div className="gh-repo-actions">
                    {linked ? (
                      <button
                        type="button"
                        className="button-quiet"
                        disabled={busy !== null}
                        onClick={() => openLinkedProject(linked)}
                      >
                        Open project
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button-quiet"
                        disabled={busy !== null || !inTauri()}
                        onClick={() => void clone(entry)}
                      >
                        {cloning ? "Cloning" : "Clone & open"}
                      </button>
                    )}
                    {state.workspaceRoot && !link && (
                      <button
                        type="button"
                        className={cx("button-ghost")}
                        disabled={busy !== null}
                        onClick={() => void linkCurrentFolder(entry)}
                      >
                        {linking ? "Linking" : "Link folder"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <p className="page-note">
                {busy === "repos" ? "Fetching repositories…" : "No repositories match."}
              </p>
            )}
          </div>

          <div className="gh-create">
            <label className="field">
              <span>New repository</span>
              <input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="lantas-experiment"
                spellCheck={false}
              />
            </label>
            <label className="toggle-inline">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(event) => setIsPrivate(event.target.checked)}
              />
              Private
            </label>
            <button
              type="button"
              className="button-primary"
              disabled={!newName.trim() || busy !== null}
              onClick={async () => {
                setBusy("create");
                setError("");
                try {
                  const created = await createRepo(newName.trim(), isPrivate);
                  setRepos((current) => [created, ...current]);
                  setNewName("");
                  notify(`${created.full_name} created`);
                  setNotice(
                    `Created ${created.full_name}. Use Clone & open to work on it here, or Link folder to connect the open project.`,
                  );
                } catch (caught) {
                  setError(errorText(caught));
                } finally {
                  setBusy(null);
                }
              }}
            >
              Create
            </button>
          </div>
        </>
      )}
    </section>
  );
}
