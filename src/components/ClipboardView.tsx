import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inTauri } from "../lib/native";
import { useStore } from "../lib/store";
import { timeAgo } from "../lib/util";
import { Icon } from "./Icons";
import "../styles-clipboard.css";

/**
 * Clipboard history.
 *
 * The desktop app watches the system clipboard and keeps the last 80 text items
 * in `~/.lantas/clipboard-history.json`. This page reads that list through
 * Tauri commands, so a copied link or code snippet is still here after a
 * restart. The native side owns the capture and the reset timer; this view
 * searches, copies back, deletes and clears, and sets how long a clip lives.
 */
interface ClipboardEntry {
  id: string;
  text: string;
  at: number;
  source?: string;
}

interface ClipSettings {
  ttlSeconds: number;
}

const REFRESH_MS = 2500;

/** Reset windows offered in the console. 0 means clips stay until cleared. */
const TTL_OPTIONS: Array<{ seconds: number; label: string }> = [
  { seconds: 300, label: "5 minutes" },
  { seconds: 1800, label: "30 minutes" },
  { seconds: 3600, label: "1 hour" },
  { seconds: 21600, label: "6 hours" },
  { seconds: 86400, label: "24 hours" },
  { seconds: 604800, label: "7 days" },
  { seconds: 0, label: "Never" },
];

function ttlLabel(seconds: number): string {
  return TTL_OPTIONS.find((option) => option.seconds === seconds)?.label ?? `${Math.round(seconds / 60)} min`;
}

function resetsIn(at: number, ttlSeconds: number): string {
  if (!ttlSeconds) return "kept";
  const left = Math.max(0, at + ttlSeconds * 1000 - Date.now());
  if (left < 60_000) return "resets in <1 min";
  if (left < 3_600_000) return `resets in ${Math.round(left / 60_000)} min`;
  if (left < 86_400_000) return `resets in ${Math.round(left / 3_600_000)} h`;
  return `resets in ${Math.round(left / 86_400_000)} d`;
}

function previewKind(text: string): string {
  const trimmed = text.trim();
  if (/^https?:\/\//i.test(trimmed)) return "url";
  if (/^[{[]/.test(trimmed)) return "json";
  if (/\n/.test(trimmed)) return "multiline";
  return "text";
}

export function ClipboardView() {
  const { notify } = useStore();
  const native = inTauri();
  const [items, setItems] = useState<ClipboardEntry[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ttlSeconds, setTtlSeconds] = useState(86400);
  const [savingTtl, setSavingTtl] = useState(false);
  const alive = useRef(true);

  const invokeClipboard = useCallback(async <T,>(command: string, args?: Record<string, unknown>) => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(command, args);
  }, []);

  const refresh = useCallback(async () => {
    if (!native) {
      setLoading(false);
      return;
    }
    try {
      const list = await invokeClipboard<ClipboardEntry[]>("clipboard_history");
      if (!alive.current) return;
      setItems(Array.isArray(list) ? list : []);
      setError("");
    } catch (cause) {
      if (!alive.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [invokeClipboard, native]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    if (native) {
      void invokeClipboard<ClipSettings>("clipboard_settings")
        .then((value) => {
          if (alive.current && value && Number.isFinite(value.ttlSeconds)) {
            setTtlSeconds(value.ttlSeconds);
          }
        })
        .catch(() => {
          /* older build without the settings command */
        });
    }
    if (!native) {
      return () => {
        alive.current = false;
      };
    }
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [invokeClipboard, native, refresh]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (item) =>
        item.text.toLowerCase().includes(needle) ||
        (item.source ?? "").toLowerCase().includes(needle),
    );
  }, [items, query]);

  const copy = async (item: ClipboardEntry) => {
    try {
      await invokeClipboard("clipboard_copy", { text: item.text });
      setCopiedId(item.id);
      notify("Copied to the clipboard");
      window.setTimeout(() => {
        setCopiedId((current) => (current === item.id ? null : current));
      }, 1400);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not copy", "error");
    }
  };

  const remove = async (item: ClipboardEntry) => {
    try {
      await invokeClipboard("clipboard_delete", { id: item.id });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not remove the item", "error");
    }
  };

  const clearAll = async () => {
    if (!window.confirm("Clear all clipboard history?")) return;
    setBusy(true);
    try {
      await invokeClipboard("clipboard_clear");
      setItems([]);
      notify("Clipboard history cleared");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not clear history", "error");
    } finally {
      setBusy(false);
    }
  };

  const changeTtl = async (next: number) => {
    const previous = ttlSeconds;
    setTtlSeconds(next);
    setSavingTtl(true);
    try {
      await invokeClipboard<ClipSettings>("clipboard_set_ttl", { seconds: next });
      notify(next === 0 ? "Clipboard history will not reset on its own" : `Clipboard history resets after ${ttlLabel(next)}`);
      void refresh();
    } catch (cause) {
      setTtlSeconds(previous);
      notify(cause instanceof Error ? cause.message : "Could not save the reset time", "error");
    } finally {
      setSavingTtl(false);
    }
  };

  const totalChars = useMemo(() => items.reduce((sum, item) => sum + item.text.length, 0), [items]);

  return (
    <section className="clipboard-page clipboard-console">
      <header className="clipboard-head">
        <div className="clipboard-head-copy">
          <span className="clipboard-eyebrow">
            <Icon name="copy" size={12} /> Local history
          </span>
          <h1>Clipboard</h1>
          <p className="clipboard-lede">
            Text you copy on this Mac, newest first. Copy an item back or remove it. Nothing
            leaves this computer.
          </p>
        </div>
        <div className="clipboard-head-actions">
          <button
            type="button"
            className="clipboard-btn"
            onClick={() => void refresh()}
            disabled={!native}
            title="Read the history again"
          >
            <Icon name="refresh" size={13} />
            Refresh
          </button>
          <button
            type="button"
            className="clipboard-btn is-danger"
            onClick={() => void clearAll()}
            disabled={!native || busy || items.length === 0}
          >
            <Icon name="trash" size={13} />
            Clear all
          </button>
        </div>
      </header>

      {!native ? (
        <div className="clipboard-empty">
          <Icon name="copy" size={22} />
          <p>Clipboard history is watched by the Lantas desktop app on a Mac.</p>
        </div>
      ) : (
        <>
          <div className="clip-console-bar" aria-label="Clipboard endpoint">
            <div className="clip-endpoint">
              <span className="clip-method">GET</span>
              <code>/v1/clipboard/history</code>
              <span className="clip-live">
                <span className="clip-live-dot" /> local
              </span>
            </div>
            <div className="clip-metrics">
              <span className="clip-metric">
                <strong>{items.length}</strong> items
              </span>
              <span className="clip-metric">
                <strong>{totalChars.toLocaleString()}</strong> chars
              </span>
              <span className="clip-metric">
                limit <strong>80</strong>
              </span>
            </div>
          </div>

          <div className="clipboard-toolbar">
            <label className="clipboard-search">
              <Icon name="search" size={13} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search text, source or kind…"
                spellCheck={false}
                aria-label="Search clipboard history"
              />
              {query && (
                <button
                  type="button"
                  className="clip-search-clear"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                >
                  <Icon name="close" size={11} />
                </button>
              )}
            </label>
            <label className="clip-ttl">
              <span className="clip-ttl-label">
                <Icon name="clock" size={12} />
                Reset history after
              </span>
              <span className="clip-select-wrap">
                <select
                  className="clip-select"
                  value={ttlSeconds}
                  onChange={(event) => void changeTtl(Number(event.target.value))}
                  disabled={savingTtl}
                  aria-label="Reset clipboard history after"
                >
                  {TTL_OPTIONS.map((option) => (
                    <option key={option.seconds} value={option.seconds}>
                      {option.label}
                    </option>
                  ))}
                  {!TTL_OPTIONS.some((option) => option.seconds === ttlSeconds) && (
                    <option value={ttlSeconds}>{ttlLabel(ttlSeconds)}</option>
                  )}
                </select>
                <Icon name="chevronDown" size={11} />
              </span>
            </label>
          </div>

          <p className="clip-ttl-note" data-saving={savingTtl ? "1" : undefined}>
            {ttlSeconds === 0
              ? "Clips stay until you remove them or reach 80 items."
              : `Clips older than ${ttlLabel(ttlSeconds)} leave on their own. Existing older clips were removed.`}
          </p>

          {error && <p className="clipboard-error">{error}</p>}

          {loading ? (
            <ul className="clipboard-list clip-skeleton-list" aria-label="Loading clipboard history">
              {[0, 1, 2].map((row) => (
                <li className="clipboard-item clip-skeleton" key={row}>
                  <span className="clip-skel-line is-short" />
                  <span className="clip-skel-line" />
                  <span className="clip-skel-line is-mid" />
                </li>
              ))}
            </ul>
          ) : filtered.length === 0 ? (
            <div className="clipboard-empty">
              <Icon name={items.length === 0 ? "copy" : "search"} size={22} />
              <p>
                {items.length === 0
                  ? "Nothing copied yet. Copy text in any app and it appears here."
                  : "No copied text matches that search."}
              </p>
              {items.length > 0 && (
                <button type="button" className="clipboard-btn" onClick={() => setQuery("")}>
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <ul className="clipboard-list">
              {filtered.map((item, index) => {
                const kind = previewKind(item.text);
                return (
                  <li className="clipboard-item" key={item.id}>
                    <div className="clip-item-head">
                      <span className="clip-item-index">#{String(index + 1).padStart(2, "0")}</span>
                      <span className="clip-item-kind" data-kind={kind}>
                        {kind}
                      </span>
                      <span className="clip-item-source">{item.source || "clipboard"}</span>
                      <span className="clip-item-spacer" />
                      <span className="clip-item-meta">{item.text.length.toLocaleString()} chars</span>
                      <span className="clip-item-dot" aria-hidden="true" />
                      <span className="clip-item-meta">{timeAgo(item.at)}</span>
                      <span className="clip-item-reset">{resetsIn(item.at, ttlSeconds)}</span>
                    </div>
                    <pre className="clipboard-text">{item.text}</pre>
                    <div className="clipboard-meta">
                      <span className="clipboard-time">
                        {new Date(item.at).toLocaleString()}
                      </span>
                      <span className="clipboard-item-actions">
                        <button
                          type="button"
                          className="clipboard-action"
                          onClick={() => void copy(item)}
                          disabled={copiedId === item.id}
                        >
                          <Icon name={copiedId === item.id ? "check" : "copy"} size={12} />
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </button>
                        <button
                          type="button"
                          className="clipboard-action is-danger"
                          onClick={() => void remove(item)}
                          aria-label="Delete this item"
                          title="Delete"
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
