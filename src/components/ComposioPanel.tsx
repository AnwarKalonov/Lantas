import { useEffect, useMemo, useState } from "react";
import {
  CATALOG,
  keyPresent,
  connectToolkit,
  fetchInboxPage,
  listConnections,
  revokeConnection,
  saveComposioKey,
  signInWithComposio,
  type Connection,
  type InboxItem,
  type IntegrationCategory,
} from "../lib/composio";
import { inTauri, openExternal } from "../lib/native";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { AppLogo } from "./AppLogo";
import { Icon } from "./Icons";

const CATEGORIES: Array<IntegrationCategory | "All"> = [
  "All",
  "Communication",
  "Productivity",
  "Developer",
  "CRM",
  "Storage",
  "Social",
];

/**
 * Composio apps: one key, then connect Gmail, Slack, Notion and the rest.
 * `embedded` puts the same panel inside Settings → Integrations, where the
 * page already owns the heading.
 */
export function ComposioPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const { notify } = useStore();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<IntegrationCategory | "All">("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [pendingUrl, setPendingUrl] = useState("");
  const [pendingTimedOut, setPendingTimedOut] = useState(false);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [inboxCursor, setInboxCursor] = useState<string | null>(null);
  const [inboxError, setInboxError] = useState("");
  const [hasKey, setHasKey] = useState(() => keyPresent());
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [keyError, setKeyError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const ready = hasKey;

  const active = useMemo(() => {
    const map = new Map<string, Connection>();
    connections.forEach((item) => {
      if (item.status === "ACTIVE") map.set(item.toolkit, item);
    });
    return map;
  }, [connections]);

  const refresh = async () => {
    if (!ready) return;
    setBusy("sync");
    setError("");
    try {
      setConnections(await listConnections());
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(
        /failed to fetch|network|load failed/i.test(message) && !inTauri()
          ? "The web preview blocks Composio's API. The app calls it through Rust, so connections work in the desktop build."
          : /failed to fetch|network|load failed/i.test(message)
            ? "Composio could not be reached from the app. Check the connection and that the key is a project key (ak_…) or a personal key (uak_…), then retry."
            : message,
      );
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (hasKey) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasKey]);

  // OAuth finishes in another browser. Timer polling can be throttled while
  // Lantas is in the background, so coming back to the app is a real signal to
  // read the connections again instead of waiting for the next tick.
  useEffect(() => {
    if (!hasKey) return;
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasKey]);

  useEffect(() => {
    if (!pending) return;
    setPendingTimedOut(false);
    const poll = window.setInterval(async () => {
      try {
        const next = await listConnections();
        setConnections(next);
        if (next.some((item) => item.toolkit === pending && item.status === "ACTIVE")) {
          setPending(null);
          setPendingUrl("");
          setPendingTimedOut(false);
          setError("");
          notify(`${pending} connected`);
          void refresh();
        }
      } catch {
        /* keep waiting; the next tick asks again */
      }
    }, 2500);
    // After four minutes keep the connect link and Check now button on screen
    // instead of dropping the whole pending box with no way back.
    const stop = window.setTimeout(() => setPendingTimedOut(true), 240_000);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  // The direct Google card points here when it cannot run in the desktop app;
  // clear a filter so the Gmail card is actually on screen.
  useEffect(() => {
    const openGmail = () => {
      setQuery("");
      setCategory("All");
      window.requestAnimationFrame(() => {
        document.getElementById("market-gmail")?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
    };
    window.addEventListener("lantas:gmail-card", openGmail);
    return () => window.removeEventListener("lantas:gmail-card", openGmail);
  }, []);

  const saveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = keyDraft.trim();
    if (!value) return;
    if (!/^(ak_|uak_)/.test(value)) {
      setKeyError("Composio keys start with ak_ (project) or uak_ (personal)");
      return;
    }
    setError("");
    setKeyError("");
    try {
      await saveComposioKey(value);
      setHasKey(true);
      setKeyOpen(false);
      setKeyDraft("");
      notify("Composio key saved on this Mac");
      void refresh();
    } catch (caught) {
      setKeyError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  /** Composio's own browser sign-in (PKCE), copied from OpenMausBot. */
  const signIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    setKeyError("");
    setError("");
    try {
      await signInWithComposio((url) => {
        void openLink(url);
      });
      setHasKey(true);
      setKeyOpen(false);
      setKeyDraft("");
      notify("Signed in with Composio");
      void refresh();
    } catch (caught) {
      setKeyError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSigningIn(false);
    }
  };

  /** Opens a Composio link, and says so when no browser took it. */
  const openLink = async (url: string) => {
    if (!url) return;
    const opened = await openExternal(url, "chrome");
    if (!opened) notify("No browser opened — copy the link and paste it into one", "error");
  };

  const connect = async (app: string, name: string) => {
    setBusy(app);
    setError("");
    // A tab opened after the API round trip is treated as a popup and blocked,
    // so claim one on the click itself and point it at the link when it lands.
    const tab = inTauri() ? null : window.open("about:blank", "_blank");
    try {
      const url = await connectToolkit(app);
      setPendingUrl(url);
      setPendingTimedOut(false);
      setPending(app);
      if (tab) {
        tab.location.href = url;
        notify(`Finish connecting ${name} in the tab that just opened`);
        return;
      }
      const opened = await openExternal(url, "chrome");
      notify(
        opened
          ? `Finish connecting ${name} in your browser`
          : `Your browser did not open — press “Open link” on ${name}`,
        opened ? "default" : "error",
      );
    } catch (caught) {
      try {
        tab?.close();
      } catch {
        /* already gone */
      }
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      notify(message, "error");
    } finally {
      setBusy(null);
    }
  };

  const readInbox = async (more = false) => {
    setBusy("inbox");
    setInboxError("");
    try {
      const page = await fetchInboxPage({
        limit: 25,
        cursor: more ? inboxCursor : null,
        query: "is:unread",
      });
      setInbox((current) => {
        const base = more ? current : [];
        const seen = new Set(base.map((item) => item.id));
        return [...base, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setInboxCursor(page.nextCursor);
    } catch (caught) {
      setInboxError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };

  const visible = CATALOG.filter(
    (app) =>
      (category === "All" || app.category === category) &&
      (query.trim()
        ? `${app.name} ${app.blurb} ${app.category}`
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        : true),
  );

  return (
    <section className={cx("market", embedded && "is-embedded")}>
      <div className={cx("market-head", embedded && "is-embedded")}>
        {!embedded && (
          <div>
            <h2>Marketplace</h2>
            <p className="market-lede">
              Connect the apps you already use. Each person adds their own Composio key once, and
              Lantas keeps it on this Mac.
            </p>
          </div>
        )}
        <div className="market-status">
          {ready ? (
            <>
              <span className="status-dot is-ok" />
              <span>{active.size} connected</span>
              <button type="button" className="text-button" onClick={() => void refresh()}>
                {busy === "sync" ? "Syncing" : "Refresh"}
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => setKeyOpen((open) => !open)}
              >
                Key
              </button>
            </>
          ) : (
            <span className="tag">Your key</span>
          )}
        </div>
      </div>

      {(!ready || keyOpen) && (
        <form className="market-key" onSubmit={saveKey}>
          <div>
            <h3>{ready ? "Replace your Composio key" : "Connect Composio"}</h3>
            <p>
              Sign in with Composio to use the apps you already connected there, or paste a key:
              ak_ for a project, uak_ for your own apps. It stays on this Mac and is only sent to
              Composio.
            </p>
          </div>
          <div className="market-key-row">
            <input
              type="password"
              value={keyDraft}
              onChange={(event) => setKeyDraft(event.target.value)}
              placeholder="ak_… or uak_…"
              autoComplete="off"
              spellCheck={false}
              aria-label="Composio API key"
            />
            <button type="submit" className="button-primary" disabled={!keyDraft.trim()}>
              Save key
            </button>
            <button
              type="button"
              className="button-primary"
              onClick={() => void signIn()}
              disabled={signingIn}
            >
              {signingIn ? "Waiting for Composio…" : "Sign in with Composio"}
            </button>
            <a
              className="text-button"
              href="https://dashboard.composio.dev"
              target="_blank"
              rel="noreferrer"
            >
              Get a key
            </a>
          </div>
          {keyError && <p className="status-line is-error">{keyError}</p>}
        </form>
      )}

      <div className="market-toolbar">
        <label className="market-search">
          <Icon name="search" size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search integrations"
            spellCheck={false}
          />
        </label>
        <div className="market-tabs">
          {CATEGORIES.map((item) => (
            <button
              key={item}
              type="button"
              className={cx("market-tab", category === item && "is-active")}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="status-line is-error">
          {error}{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => void openLink("https://dashboard.composio.dev")}
          >
            Open Composio
          </button>
        </p>
      )}
      {pending && (
        <div className="market-pending">
          <span>
            {pendingTimedOut
              ? `Still waiting for ${pending} authorization. Finish the sign-in in your browser, then press Check now, or open the connect link again.`
              : `Waiting for ${pending} authorization. Finish the sign-in in your browser, then come back here — it checks again as soon as Lantas is in front.`}
            {pending === "gmail" && (
              <>
                {" "}
                If Google says the app is unverified, open <b>Advanced</b> and choose{" "}
                <b>Continue</b>.
              </>
            )}
          </span>
          <span className="market-pending-actions">
            <button
              type="button"
              className="text-button"
              onClick={async () => {
                try {
                  const next = await listConnections();
                  setConnections(next);
                  if (next.some((item) => item.toolkit === pending && item.status === "ACTIVE")) {
                    setPending(null);
                    setPendingUrl("");
                    setPendingTimedOut(false);
                    setError("");
                    notify(`${pending} connected`);
                    return;
                  }
                } catch {
                  /* fall through to refresh */
                }
                await refresh();
                notify("Not connected yet — finish the Google sign-in first", "error");
              }}
            >
              Check now
            </button>
          </span>
          {pendingUrl && (
            <span className="market-pending-actions">
              <a
                className="text-button"
                href={pendingUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  // The desktop webview swallows target=_blank, so hand the URL
                  // to the OS and let the click do nothing else.
                  if (!inTauri()) return;
                  event.preventDefault();
                  void openLink(pendingUrl);
                }}
              >
                Open connect link
              </a>
              <button
                type="button"
                className="text-button"
                onClick={() => void openLink(pendingUrl)}
              >
                Open in Chrome
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  navigator.clipboard?.writeText(pendingUrl).catch(() => {});
                  notify("Connect link copied");
                }}
              >
                Copy link
              </button>
            </span>
          )}
        </div>
      )}

      <div className="market-grid">
        {visible.map((app) => {
          const account = active.get(app.slug);
          const working = busy === app.slug || pending === app.slug;
          return (
            <article
              id={`market-${app.slug}`}
              className={cx("market-card", account && "is-connected")}
              key={app.slug}
            >
              <div className="market-card-top">
                <div className="market-logo">
                  <AppLogo slug={app.icon} name={app.name} size={20} eager domain={app.domain} />
                </div>
                <div className="market-card-text">
                  <h3>{app.name}</h3>
                  <p>{app.blurb}</p>
                </div>
              </div>
              <div className="market-card-foot">
                <span className="market-cat">{app.category}</span>
                {account ? (
                  <span className="market-card-actions">
                    <span className="market-connected">
                      <Icon name="check" size={11} /> Connected
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      onClick={async () => {
                        await revokeConnection(account.id);
                        notify(`${app.name} disconnected`);
                        void refresh();
                      }}
                    >
                      Disconnect
                    </button>
                  </span>
                ) : (
                  pending === app.slug && pendingUrl ? (
                    <button
                      type="button"
                      className="market-connect"
                      onClick={() => void openLink(pendingUrl)}
                    >
                      Open link
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="market-connect"
                      disabled={!ready || working}
                      onClick={() => void connect(app.slug, app.name)}
                    >
                      {working ? "Waiting…" : ready ? "Connect" : "Unavailable"}
                    </button>
                  )
                )}
              </div>
            </article>
          );
        })}
        {visible.length === 0 && <p className="market-empty">No integrations match that search.</p>}
      </div>

      {active.has("gmail") && (
        <div className="market-inbox">
          <div className="section-head">
            <h3>Gmail</h3>
            <span className="market-inbox-meta">
              {inbox.length > 0
                ? `${inbox.length} loaded${inboxCursor ? " · more available" : ""}`
                : "Unread, 25 at a time"}
            </span>
            <button
              type="button"
              className="button-quiet"
              onClick={() => void readInbox(inbox.length > 0)}
              disabled={busy === "inbox"}
            >
              {busy === "inbox"
                ? "Reading"
                : inbox.length > 0 && inboxCursor
                  ? "Load more"
                  : "Read unread"}
            </button>
          </div>
          {inboxError && <p className="status-line is-error">{inboxError}</p>}
          {inbox.length === 0 && !inboxError ? (
            <p className="page-note">
              Ask the chat <code>summarize my inbox</code> and it reads through this connection with
              pagination, not a fixed six-message sample.
            </p>
          ) : (
            <ul className="market-mail">
              {inbox.map((item) => (
                <li key={item.id}>
                  <Icon name="message" size={12} />
                  <span>{item.subject}</span>
                  <small>{item.from}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
